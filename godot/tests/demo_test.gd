## Drives the demo scene headless with real input events pushed through the viewport: the library loads
## and renders, the arrow keys move between categories and presets, Enter plays, the number keys fire the
## pads, S stops, and clicks on a preset row and on a pad play them.
##   godot --headless --path godot -s res://tests/demo_test.gd
## Exits 0 when every check passes, 1 otherwise.
extends SceneTree

const Demo = preload("res://demo/demo.gd")
const TIMEOUT_FRAMES := 20000

var demo: Variant
var _passed := 0
var _failed := 0
var _started := false


func _process(_delta: float) -> bool:
	if not _started:
		_started = true
		_run()
	return false


func _check(ok: bool, message: String) -> void:
	if ok:
		_passed += 1
		print("PASS ", message)
	else:
		_failed += 1
		printerr("FAIL ", message)


func _key(keycode: Key) -> void:
	_key_now(keycode)
	await process_frame


## A key pressed and let go, handled at once (the window's viewport runs _unhandled_input before returning).
func _key_now(keycode: Key) -> void:
	var down := InputEventKey.new()
	down.keycode = keycode
	down.physical_keycode = keycode
	down.pressed = true
	root.push_input(down)
	var up: InputEventKey = down.duplicate()
	up.pressed = false
	root.push_input(up)


func _click(pos: Vector2) -> void:
	var down := InputEventMouseButton.new()
	down.button_index = MOUSE_BUTTON_LEFT
	down.pressed = true
	down.position = pos
	down.global_position = pos
	root.push_input(down)
	var up: InputEventMouseButton = down.duplicate()
	up.pressed = false
	root.push_input(up)
	await process_frame


func _playing_count() -> int:
	var n := 0
	for player: AudioStreamPlayer in demo.players:
		if player.playing:
			n += 1
	return n


func _run() -> void:
	# Give the headless window the demo's 1600 x 900 so the scene lays out as in a real window.
	root.size = Vector2i(1600, 900)
	demo = load("res://demo/demo.tscn").instantiate()
	root.add_child(demo)
	await process_frame
	_check(demo.size == Vector2(1600, 900), "the demo fills the 1600 x 900 window (size %s)" % demo.size)
	var waited := 0
	while demo.renders.size() < demo.presets.size() and waited < TIMEOUT_FRAMES:
		await process_frame
		waited += 1
	_check(demo.presets.size() == 56, "56 presets loaded (got %d)" % demo.presets.size())
	_check(demo.load_errors.is_empty(), "no invalid preset files")
	_check(demo.renders.size() == demo.presets.size(), "every preset rendered on the background thread (%d of %d)" % [demo.renders.size(), demo.presets.size()])
	var streams_ok := true
	for id: String in demo.renders:
		var r: Dictionary = demo.renders[id]
		var stream: AudioStreamWAV = r["stream"]
		var looped: bool = int(r["loop_end"]) > 0
		streams_ok = streams_ok and stream.format == AudioStreamWAV.FORMAT_16_BITS and stream.mix_rate == Demo.RATE \
			and not stream.stereo and stream.data.size() == int(r["samples"]) * 2 \
			and (stream.loop_mode == AudioStreamWAV.LOOP_FORWARD) == looped \
			and (not looped or stream.loop_end == int(r["loop_end"]))
	_check(streams_ok, "every stream is 16-bit mono at 44100 Hz with the preset's loop points")
	_check(Demo.CATEGORIES[demo.category] == "laser", "starts on the laser category")

	await _key(KEY_RIGHT)
	_check(Demo.CATEGORIES[demo.category] == "explosion", "Right moves to the explosion category")
	await _key(KEY_DOWN)
	_check(demo._chosen_id() == "explosion/barrel-burst", "Down chooses the second explosion preset")
	await _key(KEY_ENTER)
	_check(demo.now_id == "explosion/barrel-burst" and demo.now_player == demo.players[0] and demo.now_player.playing, "Enter plays the chosen preset")
	await _key(KEY_S)
	_check(_playing_count() == 0, "S stops every player")
	# 1 and then 5 with no frame between them: the hit lasts 181 ms, and with a frame between the presses
	# one slow frame on a loaded machine outlasted it once in four runs (wave 3), failing the second check.
	_key_now(KEY_1)
	var hit_player: AudioStreamPlayer = demo.now_player
	_check(demo.now_id == "hit/body-blow" and hit_player != demo.players[0] and hit_player.playing, "1 fires the hit pad on a pad player")
	_key_now(KEY_5)
	_check(demo.now_id == "explosion/barrel-burst" and demo.now_player != hit_player and hit_player.playing and _playing_count() == 2, "5 fires the explosion pad while the hit still plays")
	await process_frame
	await _key(KEY_LEFT)
	await _key(KEY_LEFT)
	await _key(KEY_LEFT)
	await _key(KEY_LEFT)
	await _key(KEY_LEFT)
	_check(Demo.CATEGORIES[demo.category] == "ambience", "Left wraps from hit round to ambience")
	await _key(KEY_S)

	await process_frame
	_check(demo.preset_rows.size() == 7 and demo.pad_rects.size() == 8, "the layout has 7 preset rows and 8 pads (got %d and %d)" % [demo.preset_rows.size(), demo.pad_rects.size()])
	if demo.preset_rows.size() == 7 and demo.pad_rects.size() == 8:
		await _click((demo.preset_rows[4] as Rect2).get_center())
		_check(demo._chosen_id() == "ambience/rain-on-glass" and demo.now_id == "ambience/rain-on-glass" and demo.now_player.playing, "a click on the fifth ambience row chooses and plays Rain on Glass")
		_check(demo.now_player.stream.loop_mode == AudioStreamWAV.LOOP_FORWARD, "the looping ambience plays as a forward loop")
		await _click((demo.pad_rects[3] as Rect2).get_center())
		_check(demo.now_id == "laser/charge-shot" and demo.pad_fired.has(3) and demo.now_player.playing, "a click on pad 4 plays the first laser preset, Charge Shot")
	await _key(KEY_S)
	# Give the audio thread time to free the stopped playbacks before the engine shuts down.
	await create_timer(0.2).timeout

	print("")
	print("%d passed, %d failed" % [_passed, _failed])
	demo.queue_free()
	await process_frame
	quit(1 if _failed > 0 else 0)
