## Preset reading time in the Godot runtime: Godot's own JSON parser (the reader of Ronin Audio 0.2.0)
## against rjson.gd (the reader since 0.3.0), each followed by the same validation (RPreset.parse).
##
##   godot --headless --path godot -s res://tests/parse_bench.gd
##
## Texts: the 56 demo presets, and five texts of about 64 KiB (the size limit) built to be slow to read.
## Each set is read five times; the median of the five times is printed, in milliseconds, for the reader
## alone and for the reader and the validation together. Times depend on the machine: compare the two
## readers within one run.
extends SceneTree

const RPreset = preload("res://addons/ronin_audio/rpreset.gd")
const RJson = preload("res://addons/ronin_audio/rjson.gd")

const ROUNDS := 5
const HEAD := "{\"format\":\"ronin-audio-preset\",\"version\":1,\"name\":\"Bench\""


func _init() -> void:
	var demo := PackedStringArray()
	_collect("res://demo/presets", demo)
	var sets := [
		["the %d demo presets, one read each" % demo.size(), demo],
		["64 KiB: a preset and 65 000 spaces", PackedStringArray([HEAD + " ".repeat(65000) + "}"])],
		_list("one-digit numbers", "7"),
		_list("numbers of 17 digits", "0.12345678901234567"),
		_list("numbers of 800 digits", "0." + "3".repeat(798)),
		["64 KiB: a name of 65 000 letters", PackedStringArray(["{\"x\":\"" + "n".repeat(65000) + "\"}"])],
	]
	print("preset reading time, Godot %s, median of %d rounds (ms)" % [Engine.get_version_info()["string"], ROUNDS])
	print("%-50s %12s %12s %14s %14s" % ["texts", "Godot JSON", "rjson.gd", "JSON + check", "rjson + check"])
	for entry: Array in sets:
		var texts: PackedStringArray = entry[1]
		for text in texts:
			if text.to_utf8_buffer().size() > RPreset.MAX_PRESET_BYTES:
				printerr("bench text too large: %s" % entry[0])
				quit(1)
				return
		var old_read := _median(func() -> void:
			for text in texts:
				var json := JSON.new()
				json.parse(text))
		var new_read := _median(func() -> void:
			for text in texts:
				RJson.parse(text))
		var old_all := _median(func() -> void:
			for text in texts:
				var json := JSON.new()
				if json.parse(text) == OK:
					RPreset.parse(json.data))
		var new_all := _median(func() -> void:
			for text in texts:
				RPreset.parse_text(text))
		print("%-50s %12.1f %12.1f %14.1f %14.1f" % [entry[0], old_read, new_read, old_all, new_all])
	quit(0)


## About 64 KiB of one number repeated in a list under an unknown key: [label, texts].
func _list(what: String, number: String) -> Array:
	var count: int = (65000 - HEAD.length() - 10) / (number.length() + 1)
	var items := PackedStringArray()
	items.resize(count)
	items.fill(number)
	return ["64 KiB: %d %s in a list" % [count, what], PackedStringArray([HEAD + ",\"x\":[" + ",".join(items) + "]}"])]


func _median(work: Callable) -> float:
	var times := PackedFloat64Array()
	for _r in ROUNDS:
		var t0 := Time.get_ticks_usec()
		work.call()
		times.append((Time.get_ticks_usec() - t0) / 1000.0)
	times.sort()
	return times[ROUNDS / 2]


func _collect(dir_path: String, out: PackedStringArray) -> void:
	var dir := DirAccess.open(dir_path)
	var subdirs := dir.get_directories()
	subdirs.sort()
	for sub in subdirs:
		_collect(dir_path.path_join(sub), out)
	var files := dir.get_files()
	files.sort()
	for name in files:
		if name.ends_with(".json"):
			out.append(FileAccess.get_file_as_string(dir_path.path_join(name)))
