## Parity renderer: renders every preset in a folder with the GDScript runtime and writes the raw
## results for scripts/parity.ts to compare with the TypeScript renderer.
##
##   godot --headless --path godot -s res://tests/parity.gd -- --presets=<dir> --out=<dir> --rate=44100
##
## For each <dir>/<category>/<name>.json it writes <out>/<category>/<name>.f64 (the float64 samples,
## little endian) and <name>.s16 (the bytes RoninAudio.to_stream() puts in the AudioStreamWAV), and
## finally <out>/timings.json with the render time of each preset.
extends SceneTree

const RoninAudioApi = preload("res://addons/ronin_audio/ronin_audio.gd")


func _init() -> void:
	var presets_dir := ""
	var out_dir := ""
	var rate := 44100
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--presets="):
			presets_dir = arg.substr(10)
		elif arg.begins_with("--out="):
			out_dir = arg.substr(6)
		elif arg.begins_with("--rate="):
			rate = int(arg.substr(7))
	if presets_dir == "" or out_dir == "":
		printerr("usage: -s res://tests/parity.gd -- --presets=<dir> --out=<dir> [--rate=44100]")
		quit(2)
		return
	var files := _json_files(presets_dir, "")
	files.sort()
	var timings := {}
	var failures := 0
	for rel in files:
		var text := FileAccess.get_file_as_string(presets_dir.path_join(rel))
		var parsed: Dictionary = RoninAudioApi.parse_preset_text(text)
		if not parsed["ok"]:
			printerr("invalid preset ", rel, ": ", parsed["errors"])
			failures += 1
			continue
		var t0 := Time.get_ticks_usec()
		var rendered: Dictionary = RoninAudioApi.render(parsed["preset"], rate)
		var stream: AudioStreamWAV = RoninAudioApi.to_stream(rendered)
		var usec := Time.get_ticks_usec() - t0
		var samples: PackedFloat64Array = rendered["samples"]
		var base := out_dir.path_join(rel.get_basename())
		DirAccess.make_dir_recursive_absolute(base.get_base_dir())
		var f64 := FileAccess.open(base + ".f64", FileAccess.WRITE)
		f64.store_buffer(samples.to_byte_array())
		f64.close()
		var s16 := FileAccess.open(base + ".s16", FileAccess.WRITE)
		s16.store_buffer(stream.data)
		s16.close()
		timings[rel] = {"usec": usec, "samples": samples.size(), "loop_end": rendered["loop_end"], "stream_loop_end": stream.loop_end, "stream_mix_rate": stream.mix_rate}
		print("rendered %s: %d samples in %.1f ms" % [rel, samples.size(), usec / 1000.0])
	var tf := FileAccess.open(out_dir.path_join("timings.json"), FileAccess.WRITE)
	tf.store_string(JSON.stringify({"rate": rate, "engine": Engine.get_version_info()["string"], "presets": timings}, "  "))
	tf.close()
	quit(1 if failures > 0 else 0)


func _json_files(root: String, rel: String) -> PackedStringArray:
	var out := PackedStringArray()
	var dir := DirAccess.open(root.path_join(rel))
	if dir == null:
		return out
	for name in dir.get_directories():
		out.append_array(_json_files(root, rel.path_join(name) if rel != "" else name))
	for name in dir.get_files():
		if name.ends_with(".json"):
			out.append(rel.path_join(name) if rel != "" else name)
	return out
