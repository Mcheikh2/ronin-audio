## Ronin Audio demo for Godot 4.5: the GDScript runtime renders every bundled preset and plays it.
##
## On start it reads res://demo/presets/<category>/<name>.json, validates each file with
## parse_preset_text(), renders the presets one at a time on a background thread with render() and
## to_stream() (so the times shown are single-thread times), and plays them with AudioStreamPlayer.
##
## Keys: Left/Right category, Up/Down preset, Enter or Space play, S stop, 1-8 fire the pad of each
## category (it plays the preset last chosen in that category). The mouse works on lists and pads.
##
## RONIN Labs capture tour: run with  -- --ronin-shots=<absolute dir>  (docs/screenshots/README.md).
extends Control

# preload, not the RoninAudio class name, so the demo also runs before the editor has built its
# class cache (a fresh clone run straight from the command line).
const Ronin = preload("res://addons/ronin_audio/ronin_audio.gd")
const RLoudness = preload("res://addons/ronin_audio/rloudness.gd")

const RATE: int = 44100
const PRESET_DIR := "res://demo/presets"
const CATEGORIES := ["hit", "jump", "pickup", "laser", "explosion", "ui", "footstep", "ambience"]
const PLAYERS: int = 6
const ENVELOPE_BUCKETS: int = 1600
const FONT_500 := "res://demo/fonts/barlow-semi-condensed-latin-500-normal.woff2"
const FONT_600 := "res://demo/fonts/barlow-semi-condensed-latin-600-normal.woff2"

# The bench-instrument palette of the web tool (app/src/style.css).
const PAGE := Color("111210")
const PANEL := Color("1b1c1a")
const SCREEN := Color("0c0d0b")
const RULE := Color("2d2e2a")
const ROW := Color("24251f")
const PAD := Color("20211d")
const CREAM := Color("e8dec2")
const CREAM_2 := Color("c7bd9e")
const CREAM_3 := Color("a39d84")
const CREAM_4 := Color("5f5b4b")
const SIGNAL := Color("f0c12c")
const DANGER := Color("e38b72")

var font_body: Font
var font_label: Font
var font_title: Font
var font_value: Font

var presets: Dictionary = {}    # id ("laser/coil-snap") -> {"name", "category", "preset"}
var ids_in: Dictionary = {}     # category -> Array of ids, in file-name order
var renders: Dictionary = {}    # id -> {"samples", "loop_end", "stream", "usec", "peak", "lufs", "env"}
var load_errors: PackedStringArray = []
var render_usec_total: int = 0
var audio_samples_total: int = 0

var category: int = 3
var chosen: Dictionary = {}     # category -> index of the chosen preset
var players: Array[AudioStreamPlayer] = []
var next_pad_player: int = 1
var now_id: String = ""
var now_player: AudioStreamPlayer = null
var pending_id: String = ""
var pending_player: AudioStreamPlayer = null
var pad_fired: Dictionary = {}  # pad index -> Time.get_ticks_msec() when it fired

var cat_rows: Array[Rect2] = []
var preset_rows: Array[Rect2] = []
var pad_rects: Array[Rect2] = []

var _thread: Thread
var _mutex := Mutex.new()
var _semaphore := Semaphore.new()
var _queue: Array = []          # [id, preset copy], guarded by _mutex
var _requested: Dictionary = {}
var _stopping: bool = false


func _ready() -> void:
	font_body = _font(FONT_500, 0)
	font_label = _font(FONT_600, 1)
	font_title = _font(FONT_600, 3)
	font_value = _font(FONT_600, 0)
	for i in PLAYERS:
		var player := AudioStreamPlayer.new()
		add_child(player)
		players.append(player)
	# Closing the window stops the sounds first (see _quit_after_stopping).
	get_tree().auto_accept_quit = false
	_load_library()
	_thread = Thread.new()
	_thread.start(_worker_loop)
	var order: Array = [CATEGORIES[category]]
	for c: String in CATEGORIES:
		if c != CATEGORIES[category]:
			order.append(c)
	for c: String in order:
		for id: String in ids_in[c]:
			_request(id, false)
	# The capture autoload is looked up, not named, so the scene also loads where it is not registered
	# (a -s test script, or a game that copies only the runtime addon).
	var capture := get_node_or_null("/root/RoninCapture")
	if capture != null and capture.enabled:
		_tour(capture)


func _notification(what: int) -> void:
	if what == NOTIFICATION_WM_CLOSE_REQUEST:
		_quit_after_stopping()


## Stops every sound, then quits once the mixer has let go of them. A stopped playback is freed by the
## audio thread a few milliseconds later; quitting before that makes Godot report leaked streams.
func _quit_after_stopping() -> void:
	_stop_all()
	await get_tree().create_timer(0.2).timeout
	get_tree().quit()


func _exit_tree() -> void:
	_mutex.lock()
	_stopping = true
	_mutex.unlock()
	_semaphore.post()
	if _thread != null and _thread.is_started():
		_thread.wait_to_finish()


func _font(path: String, spacing: int) -> Font:
	var variation := FontVariation.new()
	var base: Font = load(path) if ResourceLoader.exists(path) else null
	variation.base_font = base if base != null else ThemeDB.fallback_font
	variation.spacing_glyph = spacing
	return variation


# --- library -------------------------------------------------------------------------------------

func _load_library() -> void:
	for c: String in CATEGORIES:
		ids_in[c] = []
	for c_index in CATEGORIES.size():
		chosen[c_index] = 0
		var c: String = CATEGORIES[c_index]
		var files := Array(DirAccess.get_files_at(PRESET_DIR.path_join(c)))
		files.sort()
		for file: String in files:
			if file.get_extension() != "json":
				continue
			var path := PRESET_DIR.path_join(c).path_join(file)
			var parsed: Dictionary = Ronin.parse_preset_text(FileAccess.get_file_as_string(path))
			if not parsed["ok"]:
				load_errors.append("%s: %s" % [path, "; ".join(parsed["errors"])])
				printerr("[demo] invalid preset ", path, ": ", parsed["errors"])
				continue
			var id := c + "/" + file.get_basename()
			presets[id] = {"name": parsed["preset"]["name"], "category": c, "preset": parsed["preset"]}
			ids_in[c].append(id)
	print("[demo] loaded %d presets from %s (%d invalid)" % [presets.size(), PRESET_DIR, load_errors.size()])


func _request(id: String, urgent: bool) -> void:
	if renders.has(id):
		return
	_mutex.lock()
	if _requested.has(id):
		if urgent:
			for i in _queue.size():
				if _queue[i][0] == id:
					var job: Array = _queue[i]
					_queue.remove_at(i)
					_queue.push_front(job)
					break
		_mutex.unlock()
		return
	_requested[id] = true
	var job := [id, (presets[id]["preset"] as Dictionary).duplicate(true)]
	if urgent:
		_queue.push_front(job)
	else:
		_queue.push_back(job)
	_mutex.unlock()
	_semaphore.post()


func _worker_loop() -> void:
	while true:
		_semaphore.wait()
		_mutex.lock()
		var stop := _stopping
		var job: Array = [] if _queue.is_empty() else _queue.pop_front()
		_mutex.unlock()
		if stop:
			return
		if job.is_empty():
			continue
		var t0 := Time.get_ticks_usec()
		var rendered: Dictionary = Ronin.render(job[1], RATE)
		var stream: AudioStreamWAV = Ronin.to_stream(rendered)
		var usec := Time.get_ticks_usec() - t0
		var samples: PackedFloat64Array = rendered["samples"]
		var env := _envelope(samples, ENVELOPE_BUCKETS)
		var peak := 0.0
		for v in env:
			peak = maxf(peak, absf(v))
		var lufs: float = RLoudness.loudness(samples, RATE)
		_on_rendered.call_deferred(job[0], {"samples": samples.size(), "loop_end": rendered["loop_end"], "stream": stream, "usec": usec, "peak": peak, "lufs": lufs, "env": env})


static func _envelope(samples: PackedFloat64Array, buckets: int) -> PackedFloat32Array:
	var env := PackedFloat32Array()
	env.resize(buckets * 2)
	var n := samples.size()
	for b in buckets:
		var start: int = b * n / buckets
		var stop: int = maxi(start + 1, (b + 1) * n / buckets)
		var lo := 0.0
		var hi := 0.0
		if start < n:
			lo = samples[start]
			hi = lo
			for i in range(start + 1, mini(stop, n)):
				var s := samples[i]
				if s < lo:
					lo = s
				elif s > hi:
					hi = s
		env[b * 2] = lo
		env[b * 2 + 1] = hi
	return env


func _on_rendered(id: String, result: Dictionary) -> void:
	renders[id] = result
	render_usec_total += int(result["usec"])
	audio_samples_total += int(result["samples"])
	print("[demo] rendered %s: %d samples in %.1f ms" % [id, result["samples"], result["usec"] / 1000.0])
	if renders.size() == presets.size():
		var audio := audio_samples_total / float(RATE)
		var secs := render_usec_total / 1e6
		print("[demo] all %d presets rendered: %.1f s of audio in %.2f s of GDScript time on one thread (%.1fx real time)" % [renders.size(), audio, secs, audio / maxf(secs, 1e-9)])
	if pending_id == id:
		pending_id = ""
		_play(id, pending_player)
	queue_redraw()


# --- actions -------------------------------------------------------------------------------------

func _chosen_id(c_index: int = category) -> String:
	var ids: Array = ids_in[CATEGORIES[c_index]]
	if ids.is_empty():
		return ""
	return ids[clampi(chosen[c_index], 0, ids.size() - 1)]


func _set_category(c_index: int) -> void:
	category = wrapi(c_index, 0, CATEGORIES.size())
	var id := _chosen_id()
	if id != "":
		_request(id, true)
	queue_redraw()


func _choose(index: int) -> void:
	var ids: Array = ids_in[CATEGORIES[category]]
	if ids.is_empty():
		return
	chosen[category] = wrapi(index, 0, ids.size())
	_request(_chosen_id(), true)
	queue_redraw()


func _choose_id(id: String) -> void:
	var c_index := CATEGORIES.find(presets[id]["category"])
	_set_category(c_index)
	_choose(ids_in[CATEGORIES[c_index]].find(id))


func _play_chosen() -> void:
	var id := _chosen_id()
	if id != "":
		_play(id, players[0])


func _fire_pad(c_index: int) -> void:
	var id := _chosen_id(c_index)
	if id == "":
		return
	pad_fired[c_index] = Time.get_ticks_msec()
	var player := players[next_pad_player]
	next_pad_player = 1 + next_pad_player % (PLAYERS - 1)
	_play(id, player)


func _play(id: String, player: AudioStreamPlayer) -> void:
	if not renders.has(id):
		pending_id = id
		pending_player = player
		_request(id, true)
		queue_redraw()
		return
	player.stop()
	player.stream = renders[id]["stream"]
	player.play()
	now_id = id
	now_player = player
	queue_redraw()


func _stop_all() -> void:
	for player in players:
		player.stop()
	pending_id = ""
	queue_redraw()


func _unhandled_input(event: InputEvent) -> void:
	var key := event as InputEventKey
	if key == null or not key.pressed:
		return
	var arrows := [KEY_LEFT, KEY_RIGHT, KEY_UP, KEY_DOWN]
	if key.echo and not arrows.has(key.keycode):
		return
	match key.keycode:
		KEY_LEFT:
			_set_category(category - 1)
		KEY_RIGHT:
			_set_category(category + 1)
		KEY_UP:
			_choose(chosen[category] - 1)
		KEY_DOWN:
			_choose(chosen[category] + 1)
		KEY_ENTER, KEY_KP_ENTER, KEY_SPACE:
			_play_chosen()
		KEY_S:
			_stop_all()
		_:
			if key.keycode >= KEY_1 and key.keycode <= KEY_8:
				_fire_pad(key.keycode - KEY_1)
			else:
				return
	get_viewport().set_input_as_handled()


func _gui_input(event: InputEvent) -> void:
	var click := event as InputEventMouseButton
	if click == null or not click.pressed or click.button_index != MOUSE_BUTTON_LEFT:
		return
	for i in cat_rows.size():
		if cat_rows[i].has_point(click.position):
			_set_category(i)
			return
	for i in preset_rows.size():
		if preset_rows[i].has_point(click.position):
			_choose(i)
			_play_chosen()
			return
	for i in pad_rects.size():
		if pad_rects[i].has_point(click.position):
			_fire_pad(i)
			return


func _process(_delta: float) -> void:
	var busy := renders.size() < presets.size() or pending_id != ""
	for player in players:
		busy = busy or player.playing
	for t: int in pad_fired.values():
		busy = busy or Time.get_ticks_msec() - t < 400
	if busy:
		queue_redraw()


# --- drawing -------------------------------------------------------------------------------------

func _draw() -> void:
	draw_rect(Rect2(Vector2.ZERO, size), PAGE)
	if size.x < 900.0 or size.y < 560.0:
		return
	var m := 16.0
	var top := 56.0
	var left_w := 300.0
	var x0 := m + left_w + m
	var main_w := size.x - x0 - m
	var scope_h := floorf(size.y * 0.5)
	var r_scope := Rect2(x0, top + m, main_w, scope_h)
	var r_read := Rect2(x0, r_scope.end.y + 12, main_w, 82)
	var bottom_y := r_read.end.y + 12
	var bottom_h := size.y - m - bottom_y
	var pads_w := floorf(main_w * 0.64)
	_draw_top_bar(top)
	_draw_browser(Rect2(m, top + m, left_w, size.y - top - 2 * m))
	_draw_scope(r_scope)
	_draw_readouts(r_read)
	_draw_pads(Rect2(x0, bottom_y, pads_w, bottom_h))
	_draw_library(Rect2(x0 + pads_w + 12, bottom_y, main_w - pads_w - 12, bottom_h))


func _text(pos: Vector2, text: String, font: Font, font_size: int, color: Color, align := HORIZONTAL_ALIGNMENT_LEFT, width := -1.0) -> void:
	draw_string(font, pos, text, align, width, font_size, color)


func _text_width(text: String, font: Font, font_size: int) -> float:
	return font.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size).x


func _panel(r: Rect2, title: String, aside: String = "") -> void:
	draw_rect(r, PANEL)
	draw_rect(r, RULE, false, 1.0)
	_text(Vector2(r.position.x + 14, r.position.y + 24), title.to_upper(), font_label, 12, CREAM_3)
	if aside != "":
		_text(Vector2(r.position.x + 14, r.position.y + 24), aside.to_upper(), font_label, 12, CREAM_3, HORIZONTAL_ALIGNMENT_RIGHT, r.size.x - 28)
	draw_line(Vector2(r.position.x, r.position.y + 36), Vector2(r.end.x, r.position.y + 36), RULE, 1.0)


func _draw_top_bar(h: float) -> void:
	draw_rect(Rect2(0, 0, size.x, h), PANEL)
	draw_line(Vector2(0, h), Vector2(size.x, h), RULE, 1.0)
	_text(Vector2(20, 36), "RONIN AUDIO", font_title, 21, CREAM)
	var x := 20 + _text_width("RONIN AUDIO", font_title, 21) + 18
	_text(Vector2(x, 35), "GODOT RUNTIME " + Ronin.VERSION, font_label, 12, CREAM_3)
	var status := "READY"
	var color := CREAM_2
	if pending_id != "":
		status = "RENDERING " + String(presets[pending_id]["name"]).to_upper()
	elif now_player != null and now_player.playing:
		status = "PLAYING  " + String(presets[now_id]["name"]).to_upper()
		color = CREAM
		var w := _text_width(status, font_label, 13)
		draw_rect(Rect2(size.x - 20 - w - 18, 25, 9, 9), SIGNAL)
	elif renders.size() < presets.size():
		status = "RENDERING LIBRARY %d / %d" % [renders.size(), presets.size()]
	_text(Vector2(0, 35), status, font_label, 13, color, HORIZONTAL_ALIGNMENT_RIGHT, size.x - 20)


func _draw_browser(r: Rect2) -> void:
	_panel(r, "Category", "%d" % CATEGORIES.size())
	cat_rows.clear()
	var y := r.position.y + 44
	for i in CATEGORIES.size():
		var row := Rect2(r.position.x + 8, y, r.size.x - 16, 28)
		cat_rows.append(row)
		var selected := i == category
		if selected:
			draw_rect(row, ROW)
			draw_rect(Rect2(row.position, Vector2(3, row.size.y)), SIGNAL)
		_text(Vector2(row.position.x + 14, row.position.y + 19), String(CATEGORIES[i]).to_upper(), font_label, 13, CREAM if selected else CREAM_2)
		_text(Vector2(row.position.x, row.position.y + 19), "%d" % ids_in[CATEGORIES[i]].size(), font_label, 12, CREAM_3, HORIZONTAL_ALIGNMENT_RIGHT, row.size.x - 12)
		y += 30
	y += 10
	draw_line(Vector2(r.position.x, y), Vector2(r.end.x, y), RULE, 1.0)
	_text(Vector2(r.position.x + 14, y + 24), "PRESETS", font_label, 12, CREAM_3)
	_text(Vector2(r.position.x + 14, y + 24), "LENGTH    RENDER", font_label, 11, CREAM_3, HORIZONTAL_ALIGNMENT_RIGHT, r.size.x - 28)
	y += 36
	draw_line(Vector2(r.position.x, y), Vector2(r.end.x, y), RULE, 1.0)
	y += 8
	preset_rows.clear()
	var ids: Array = ids_in[CATEGORIES[category]]
	for i in ids.size():
		var id: String = ids[i]
		var row := Rect2(r.position.x + 8, y, r.size.x - 16, 34)
		preset_rows.append(row)
		var selected: bool = i == chosen[category]
		if selected:
			draw_rect(row, ROW)
			draw_rect(Rect2(row.position, Vector2(3, row.size.y)), SIGNAL)
		_text(Vector2(row.position.x + 14, row.position.y + 23), presets[id]["name"], font_body, 16, CREAM if selected else CREAM_2)
		var length := "—"
		var timing := "QUEUED"
		if renders.has(id):
			length = "%.2f S" % (renders[id]["samples"] / float(RATE))
			timing = "%d MS" % roundi(renders[id]["usec"] / 1000.0)
		_text(Vector2(row.position.x, row.position.y + 22), length, font_label, 12, CREAM_3, HORIZONTAL_ALIGNMENT_RIGHT, row.size.x - 76)
		_text(Vector2(row.position.x, row.position.y + 22), timing, font_label, 12, CREAM_3, HORIZONTAL_ALIGNMENT_RIGHT, row.size.x - 12)
		y += 36
	# Key help, drawn as key caps.
	var help := [[["LEFT", "RIGHT"], "category"], [["UP", "DOWN"], "preset"], [["ENTER", "SPACE"], "play"], [["S"], "stop all"], [["1–8"], "pads"]]
	var hy := r.end.y - 14 - 25 * help.size()
	var hx := r.position.x + 14
	for item: Array in help:
		var kx := hx
		for k: String in item[0]:
			var kw := _text_width(k, font_label, 11) + 12
			draw_rect(Rect2(kx, hy, kw, 19), CREAM_4, false, 1.0)
			_text(Vector2(kx + 6, hy + 14), k, font_label, 11, CREAM_2)
			kx += kw + 4
		_text(Vector2(hx + 128, hy + 14), item[1], font_body, 13, CREAM_3)
		hy += 25


func _draw_scope(r: Rect2) -> void:
	var id := _chosen_id()
	var result: Dictionary = renders.get(id, {})
	var aside := _group(RATE) + " HZ"
	if not result.is_empty():
		aside += "  ·  LOOP" if int(result["loop_end"]) > 0 else "  ·  ONE-SHOT"
	_panel(r, "Waveform  ·  GDScript render", aside)
	var screen := Rect2(r.position.x + 14, r.position.y + 50, r.size.x - 28, r.size.y - 50 - 34)
	draw_rect(screen, SCREEN)
	var div_x := screen.size.x / 10.0
	var div_y := screen.size.y / 8.0
	var grid := Color(CREAM, 0.09)
	for i in range(1, 10):
		var x := screen.position.x + i * div_x
		draw_line(Vector2(x, screen.position.y), Vector2(x, screen.end.y), grid, 1.0)
	for j in range(1, 8):
		var y := screen.position.y + j * div_y
		draw_line(Vector2(screen.position.x, y), Vector2(screen.end.x, y), grid, 1.0)
	var cx := screen.position.x + screen.size.x / 2.0
	var cy := screen.position.y + screen.size.y / 2.0
	var axis := Color(CREAM, 0.24)
	draw_line(Vector2(screen.position.x, cy), Vector2(screen.end.x, cy), axis, 1.0)
	draw_line(Vector2(cx, screen.position.y), Vector2(cx, screen.end.y), axis, 1.0)
	for k in range(1, 50):
		var tx := screen.position.x + k * div_x / 5.0
		draw_line(Vector2(tx, cy - 3), Vector2(tx, cy + 3), axis, 1.0)
	for k in range(1, 40):
		var ty := screen.position.y + k * div_y / 5.0
		draw_line(Vector2(cx - 3, ty), Vector2(cx + 3, ty), axis, 1.0)
	draw_rect(screen, Color(CREAM, 0.22), false, 1.0)
	_text(Vector2(screen.position.x + 6, screen.position.y + 15), "+1", font_label, 11, CREAM_3)
	_text(Vector2(screen.position.x + 6, cy - 5), "0", font_label, 11, CREAM_3)
	_text(Vector2(screen.position.x + 6, screen.end.y - 6), "−1", font_label, 11, CREAM_3)
	if result.is_empty():
		_text(Vector2(screen.position.x, cy + 6), "RENDERING…", font_label, 14, CREAM_3, HORIZONTAL_ALIGNMENT_CENTER, screen.size.x)
		return
	var n := int(result["samples"])
	var seconds := n / float(RATE)
	var env: PackedFloat32Array = result["env"]
	var buckets := env.size() / 2
	var cols := int(screen.size.x)
	var half := screen.size.y / 2.0
	var points := PackedVector2Array()
	var prev_lo := 0.0
	var prev_hi := 0.0
	for c in cols:
		var b0: int = c * buckets / cols
		var b1: int = maxi(b0 + 1, (c + 1) * buckets / cols)
		var lo := 1.0
		var hi := -1.0
		for b in range(b0, mini(b1, buckets)):
			lo = minf(lo, env[b * 2])
			hi = maxf(hi, env[b * 2 + 1])
		if c > 0:
			lo = minf(lo, prev_hi)
			hi = maxf(hi, prev_lo)
		prev_lo = lo
		prev_hi = hi
		var x := screen.position.x + c + 0.5
		var y_hi := cy - hi * half
		var y_lo := maxf(cy - lo * half, y_hi + 1.0)
		points.append(Vector2(x, y_hi))
		points.append(Vector2(x, y_lo))
	if points.size() >= 2:
		draw_multiline(points, SIGNAL, 1.0)
	var loop_end := int(result["loop_end"])
	if loop_end > 0:
		var lx := screen.position.x + screen.size.x * loop_end / float(n)
		draw_dashed_line(Vector2(lx, screen.position.y), Vector2(lx, screen.end.y), CREAM_3, 1.0, 4.0)
		_text(Vector2(lx - 60, screen.position.y + 15), "LOOP", font_label, 11, CREAM_3, HORIZONTAL_ALIGNMENT_RIGHT, 54)
	if now_id == id and now_player != null and now_player.playing:
		var t := now_player.get_playback_position() + AudioServer.get_time_since_last_mix()
		var px := screen.position.x + screen.size.x * clampf(t / seconds, 0.0, 1.0)
		draw_line(Vector2(px, screen.position.y), Vector2(px, screen.end.y), Color(CREAM, 0.85), 1.0)
		_text(Vector2(px + 6, screen.position.y + 15), _time(t, seconds), font_label, 11, CREAM)
	for i in 11:
		var x := screen.position.x + i * div_x
		var label := _time(seconds * i / 10.0, seconds)
		var w := _text_width(label, font_label, 11)
		var lx := clampf(x - w / 2.0, screen.position.x, screen.end.x - w)
		_text(Vector2(lx, screen.end.y + 20), label, font_label, 11, CREAM_3)


func _time(t: float, total: float) -> String:
	if total < 1.0:
		return "%d MS" % roundi(t * 1000.0)
	return "%.2f S" % t


func _draw_readouts(r: Rect2) -> void:
	draw_rect(r, PANEL)
	draw_rect(r, RULE, false, 1.0)
	var id := _chosen_id()
	var result: Dictionary = renders.get(id, {})
	var cells := []
	if id != "":
		cells.append(["PRESET", String(presets[id]["name"]), String(presets[id]["category"]).to_upper()])
	if result.is_empty():
		for caption in ["LENGTH", "SAMPLES", "PEAK", "LOUDNESS", "RENDER", "STREAM"]:
			cells.append([caption, "—", ""])
	else:
		var n := int(result["samples"])
		var peak: float = result["peak"]
		var lufs: float = result["lufs"]
		cells.append(["LENGTH", "%.3f s" % (n / float(RATE)), ""])
		cells.append(["SAMPLES", _group(n), "AT " + _group(RATE) + " HZ"])
		cells.append(["PEAK", ("%.1f dBFS" % (20.0 * log(peak) / log(10.0))).replace("-", "−") if peak > 0.0 else "silent", ""])
		cells.append(["LOUDNESS", ("%.1f LUFS" % lufs).replace("-", "−") if is_finite(lufs) and lufs > -70.0 else "below gate", "BS.1770 GATED"])
		cells.append(["RENDER", "%.1f ms" % (int(result["usec"]) / 1000.0), "GDSCRIPT, ONE THREAD"])
		var loop_end := int(result["loop_end"])
		cells.append(["STREAM", "16-bit WAV", ("LOOP 0–%s" % _group(loop_end)) if loop_end > 0 else "ONE-SHOT"])
	var widths := [1.6, 1.0, 1.0, 1.0, 1.0, 1.0, 1.15]
	var total := 0.0
	for w: float in widths:
		total += w
	var x := r.position.x
	for i in cells.size():
		var w: float = r.size.x * widths[i] / total
		if i > 0:
			draw_line(Vector2(x, r.position.y + 12), Vector2(x, r.end.y - 12), RULE, 1.0)
		_text(Vector2(x + 16, r.position.y + 24), cells[i][0], font_label, 11, CREAM_3)
		_text(Vector2(x + 16, r.position.y + 53), cells[i][1], font_value if i == 0 else font_body, 22, CREAM)
		if cells[i][2] != "":
			_text(Vector2(x + 16, r.position.y + 72), cells[i][2], font_label, 10, CREAM_3)
		x += w


func _draw_pads(r: Rect2) -> void:
	_panel(r, "Pads  ·  keys 1–8", "each plays the preset last chosen in its category")
	pad_rects.clear()
	var inner := Rect2(r.position.x + 12, r.position.y + 48, r.size.x - 24, r.size.y - 60)
	var gap := 10.0
	var pw := (inner.size.x - 3 * gap) / 4.0
	var ph := (inner.size.y - gap) / 2.0
	var now_ms := Time.get_ticks_msec()
	for i in CATEGORIES.size():
		var rect := Rect2(inner.position.x + (i % 4) * (pw + gap), inner.position.y + (i / 4) * (ph + gap), pw, ph)
		pad_rects.append(rect)
		var age: int = now_ms - int(pad_fired.get(i, -100000))
		var lit := age < 400
		draw_rect(rect, PAD)
		draw_rect(rect, SIGNAL if lit else RULE, false, 2.0 if lit else 1.0)
		var key := Rect2(rect.position.x + 12, rect.position.y + 12, 24, 24)
		if lit:
			draw_rect(key, SIGNAL)
		else:
			draw_rect(key, CREAM_4, false, 1.0)
		_text(Vector2(key.position.x, key.position.y + 17), "%d" % (i + 1), font_label, 13, PAGE if lit else CREAM_2, HORIZONTAL_ALIGNMENT_CENTER, key.size.x)
		_text(Vector2(rect.position.x + 46, rect.position.y + 29), String(CATEGORIES[i]).to_upper(), font_label, 12, CREAM_3)
		var id := _chosen_id(i)
		if id != "":
			_text(Vector2(rect.position.x + 12, rect.end.y - 16), presets[id]["name"], font_body, 17, CREAM if lit else CREAM_2, HORIZONTAL_ALIGNMENT_LEFT, rect.size.x - 24)


func _draw_library(r: Rect2) -> void:
	_panel(r, "Library", "Godot " + Engine.get_version_info()["string"].get_slice(" ", 0))
	var audio := audio_samples_total / float(RATE)
	var secs := render_usec_total / 1e6
	var rows := [
		["PRESETS LOADED", "%d" % presets.size(), CREAM],
		["INVALID FILES", "%d" % load_errors.size(), DANGER if load_errors.size() > 0 else CREAM],
		["RENDERED", "%d / %d" % [renders.size(), presets.size()], CREAM],
		["AUDIO RENDERED", "%.1f s" % audio, CREAM],
		["GDSCRIPT TIME", "%.2f s" % secs, CREAM],
		["SPEED", ("%.1f× real time" % (audio / secs)) if secs > 0.0 else "—", CREAM],
		["OUTPUT MIX RATE", _group(roundi(AudioServer.get_mix_rate())) + " Hz", CREAM],
	]
	var y := r.position.y + 62
	for row: Array in rows:
		_text(Vector2(r.position.x + 14, y), row[0], font_label, 11, CREAM_3)
		_text(Vector2(r.position.x + 14, y + 1), row[1], font_body, 16, row[2], HORIZONTAL_ALIGNMENT_RIGHT, r.size.x - 28)
		y += 27
	if not load_errors.is_empty():
		_text(Vector2(r.position.x + 14, y + 4), load_errors[0], font_body, 12, DANGER, HORIZONTAL_ALIGNMENT_LEFT, r.size.x - 28)


static func _group(n: int) -> String:
	var digits := str(absi(n))
	var out := ""
	while digits.length() > 3:
		out = "\u2009" + digits.substr(digits.length() - 3) + out
		digits = digits.substr(0, digits.length() - 3)
	return ("−" if n < 0 else "") + digits + out


# --- capture tour (RONIN Labs screenshots) -------------------------------------------------------

func _tour(capture: Node) -> void:
	var waited := 0
	while renders.size() < presets.size() and waited < 5400:
		await capture.frames(10)
		waited += 10
	if renders.size() < presets.size():
		printerr("[demo] tour: library did not finish rendering")
	await capture.frames(30)
	_choose_id("laser/coil-snap")
	_play_chosen()
	await capture.shot("godot-1-laser", 5)
	await capture.frames(40)
	_choose_id("explosion/barrel-burst")
	_fire_pad(4)
	await capture.shot("godot-2-explosion-pad", 16)
	await capture.frames(90)
	_choose_id("ambience/rain-on-glass")
	_play_chosen()
	await capture.shot("godot-3-ambience-loop", 70)
	_stop_all()
	await get_tree().create_timer(0.2).timeout
	capture.finish()
