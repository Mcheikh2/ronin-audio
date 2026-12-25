## Validator parity, Godot side: reads every preset file of a folder with RoninAudio.load_preset() (as
## RoninAudio.load_stream() reads it) and writes each decision
## for scripts/validator-parity.ts, which reads the same files with the TypeScript validator and compares.
##
##   godot --headless --path godot -s res://tests/validator_parity.gd -- --cases=<dir> --out=<file>
##
## For each file: {"name", "ok", "errors", "preset"}, where "preset" encodes the normalised preset field by
## field in schema order (numbers as their IEEE-754 bits), so two presets compare equal only when every
## value is the same double.
extends SceneTree

const Api = preload("res://addons/ronin_audio/ronin_audio.gd")
const Schema = preload("res://addons/ronin_audio/preset_schema.gd")

## The same script as a resource, to look up and call a function an older addon may not have.
var _api_script: Script = load("res://addons/ronin_audio/ronin_audio.gd")
var _has_load_preset := false


func _init() -> void:
	var cases_dir := ""
	var out_path := ""
	for arg in OS.get_cmdline_user_args():
		if arg.begins_with("--cases="):
			cases_dir = arg.substr(8)
		elif arg.begins_with("--out="):
			out_path = arg.substr(6)
	if cases_dir == "" or out_path == "":
		printerr("usage: -s res://tests/validator_parity.gd -- --cases=<dir> --out=<file>")
		quit(2)
		return
	var dir := DirAccess.open(cases_dir)
	if dir == null:
		printerr("cannot open ", cases_dir)
		quit(2)
		return
	for method: Dictionary in _api_script.get_script_method_list():
		if method["name"] == "load_preset":
			_has_load_preset = true
	var names := dir.get_files()
	names.sort()
	var results := []
	var t0 := Time.get_ticks_usec()
	for name in names:
		var parsed := _read(cases_dir.path_join(name))
		var row := {"name": name, "ok": parsed["ok"]}
		if parsed["ok"]:
			row["preset"] = encode(Schema.SCHEMA, parsed["preset"])
		else:
			row["errors"] = Array(parsed["errors"])
		results.append(row)
	var usec := Time.get_ticks_usec() - t0
	var f := FileAccess.open(out_path, FileAccess.WRITE)
	f.store_string(JSON.stringify({"engine": Engine.get_version_info()["string"], "usec": usec, "results": results}))
	f.close()
	print("validator parity: Godot read %d files in %.1f ms" % [names.size(), usec / 1000.0])
	quit(0)


## RoninAudio.load_preset(), the steps of RoninAudio.load_stream() up to the render. An addon older than
## 0.3.0 has no load_preset(): the steps of its load_stream() are repeated here, so that
## scripts/validator-parity.ts --godot-project can measure an older release too.
func _read(path: String) -> Dictionary:
	if _has_load_preset:
		return _api_script.call("load_preset", path)
	var file := FileAccess.open(path, FileAccess.READ)
	if file == null:
		return {"ok": false, "errors": PackedStringArray(["cannot read: error %d" % FileAccess.get_open_error()])}
	if file.get_length() > Api.MAX_FILE_BYTES:
		return {"ok": false, "errors": PackedStringArray(["larger than %d bytes" % Api.MAX_FILE_BYTES])}
	return Api.parse_preset_text(file.get_as_text())


static func _bits(x: float) -> String:
	var b := PackedByteArray()
	b.resize(8)
	b.encode_double(0, x)
	return "%08x%08x" % [b.decode_u32(4), b.decode_u32(0)]


static func _codes(s: String) -> String:
	var out := PackedStringArray()
	for i in s.length():
		out.append("%x" % s.unicode_at(i))
	return ".".join(out)


static func encode(field: Dictionary, v: Variant) -> String:
	match String(field["kind"]):
		"number":
			return "f" + _bits(float(v))
		"int":
			return "i" + str(int(v))
		"enum", "string":
			return "s" + _codes(String(v))
		"bool":
			return "b1" if bool(v) else "b0"
		"const":
			if typeof(v) == TYPE_STRING:
				return "s" + _codes(String(v))
			return "i" + str(int(v))
		"object":
			var parts := PackedStringArray()
			for key: String in field["order"]:
				parts.append(key + "=" + encode(field["fields"][key], (v as Dictionary)[key]))
			return "{" + ",".join(parts) + "}"
		"array":
			var parts := PackedStringArray()
			for item: Variant in v:
				parts.append(encode(field["of"], item))
			return "[" + ",".join(parts) + "]"
	return "?"
