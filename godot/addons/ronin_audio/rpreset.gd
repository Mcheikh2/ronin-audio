## Preset validation, defaults and number snapping: the GDScript twin of src/core/preset.ts.
##
## It walks the generated SCHEMA (preset_schema.gd): unknown keys are errors, missing keys take their
## defaults, numbers must be finite and in range and are snapped to the 1/10000 grid, text may not hold
## control or bidirectional-override characters, and the whole sound may last at most MAX_SECONDS.
extends RefCounted

const Schema = preload("preset_schema.gd")
const RMath = preload("rmath.gd")
const RJson = preload("rjson.gd")

const MAX_PRESET_BYTES: int = 65536


## Parse preset JSON text. Returns {"ok": true, "preset": Dictionary} or {"ok": false, "errors": PackedStringArray}.
## A leading byte order mark is dropped first, as in src/core/preset.ts. The text is read by rjson.gd, a
## strict reader that accepts and refuses what JavaScript's JSON.parse does and reads every number as the
## same double; Godot's own JSON parser is more lenient (trailing commas, numbers such as 01) and rounds
## some numbers differently.
static func parse_text(text: String) -> Dictionary:
	if text.length() > 0 and text.unicode_at(0) == 0xFEFF:
		text = text.substr(1)
	return _parse_json(text)


## Decode the bytes of a preset file and parse them, as the TypeScript CLI reads a file (readFileSync as
## UTF-8, then parsePresetText): every invalid UTF-8 sequence reads as U+FFFD, as the WHATWG decoder of
## Node and browsers reads it, one byte order mark is dropped, and a NUL byte, which JSON allows only as
## the escape \u0000, is refused.
static func parse_bytes(bytes: PackedByteArray) -> Dictionary:
	var body := bytes
	if body.size() >= 3 and body[0] == 0xEF and body[1] == 0xBB and body[2] == 0xBF:
		body = body.slice(3)
	# Two bytes Godot's decoder reads differently, both absent from any valid UTF-8 text other than NUL:
	# * NUL ends its text. U+0001 decodes the same way around it (one byte, never part of a longer
	#   sequence), so the text keeps its length and the error is reported below.
	# * F5 to FD start a long sequence that swallows the bytes after them; the WHATWG decoder reads each as
	#   one invalid byte. FF is one invalid byte for both decoders.
	var nul: int = body.find(0)
	var long_lead := false
	for b in range(0xF5, 0xFE):
		if body.find(b) >= 0:
			long_lead = true
			break
	if nul >= 0 or long_lead:
		body = body.duplicate()
		for k in body.size():
			var b: int = body[k]
			if b == 0:
				body[k] = 1
			elif b >= 0xF5:
				body[k] = 0xFF
	# The decoder also drops a byte order mark at the start of its input: a leading space keeps a second
	# mark in the text, where JSON.parse refuses it.
	var guarded := PackedByteArray([0x20])
	guarded.append_array(body)
	var text := guarded.get_string_from_utf8().substr(1)
	if nul >= 0:
		if text.to_utf8_buffer().size() > MAX_PRESET_BYTES:
			return _too_large()
		var offset: int = nul + (bytes.size() - body.size())
		return {"ok": false, "errors": PackedStringArray(["preset: not valid JSON (a NUL byte at offset %d of the file)" % offset])}
	return _parse_json(text)


static func _too_large() -> Dictionary:
	return {"ok": false, "errors": PackedStringArray(["preset: larger than %d bytes" % MAX_PRESET_BYTES])}


static func _parse_json(text: String) -> Dictionary:
	if text.to_utf8_buffer().size() > MAX_PRESET_BYTES:
		return _too_large()
	var read: Dictionary = RJson.parse(text)
	if not read["ok"]:
		var message: String = "preset: not valid JSON (line %d, column %d: %s)" % [read["line"], read["column"], safe_text(read["error"])]
		return {"ok": false, "errors": PackedStringArray([message])}
	return parse(read["value"])


## Validate and normalise a parsed JSON value.
static func parse(value: Variant) -> Dictionary:
	var errors := PackedStringArray()
	var preset: Variant = _check(Schema.SCHEMA, value, "", errors)
	if errors.is_empty():
		var seconds: float = preset_seconds(preset)
		if seconds > Schema.MAX_SECONDS:
			errors.append("preset: the sound would last %.2f s; the limit is %d s" % [seconds, int(Schema.MAX_SECONDS)])
	if not errors.is_empty():
		return {"ok": false, "errors": errors}
	return {"ok": true, "preset": preset}


static func delay_repeats(mix: float, feedback: float) -> int:
	if not (mix > 0.0):
		return 0
	var g: float = mix
	var r: int = 0
	while g > 1.0 / 1000.0 and r < 64:
		g = g * feedback
		r = r + 1
	return r


static func preset_seconds(p: Dictionary) -> float:
	var longest: float = 0.0
	for v: Dictionary in p["voices"]:
		var e: Dictionary = v["env"]
		var s: float = v["start"] + e["attack"] + e["decay"] + e["sustainTime"] + e["release"]
		if s > longest:
			longest = s
	if p["master"]["loop"]:
		return longest
	var d: Dictionary = p["fx"]["delay"]
	return longest + delay_repeats(d["mix"], d["feedback"]) * d["time"]


static func _is_unsafe_code(c: int) -> bool:
	return c <= 0x1F or (c >= 0x7F and c <= 0x9F) or c == 0x200E or c == 0x200F \
		or (c >= 0x202A and c <= 0x202E) or (c >= 0x2066 and c <= 0x2069)


## Replace control and bidi characters with \u escapes, for printing untrusted text.
static func safe_text(text: String, max_length: int = 200) -> String:
	var out := ""
	for i in text.length():
		var c: int = text.unicode_at(i)
		if _is_unsafe_code(c):
			out += "\\u%04x" % c
		else:
			out += text[i]
	if out.length() > max_length:
		out = out.substr(0, max_length) + "..."
	return out


## Numbers in messages as JavaScript prints them: 20 rather than 20.0.
static func _num(x: float) -> String:
	if is_finite(x) and x == floor(x) and absf(x) < 1e15:
		return str(int(x))
	return str(x)


static func _describe(value: Variant) -> String:
	match typeof(value):
		TYPE_NIL:
			return "null"
		TYPE_ARRAY:
			return "an array"
		TYPE_STRING:
			return "the text \"%s\"" % safe_text(value, 40)
		TYPE_INT, TYPE_FLOAT:
			return _num(float(value))
		TYPE_DICTIONARY:
			return "an object"
		TYPE_BOOL:
			return "a boolean"
	return "a value of type %d" % typeof(value)


static func default_for(field: Dictionary) -> Variant:
	match field["kind"]:
		"number":
			return float(field["default"])
		"int":
			return int(field["default"])
		"enum", "string":
			return String(field["default"])
		"bool":
			return bool(field["default"])
		"const":
			return field["value"]
		"object":
			var out := {}
			for key: String in field["order"]:
				out[key] = default_for(field["fields"][key])
			return out
		"array":
			var items := []
			for i in int(field["default_items"]):
				items.append(default_for(field["of"]))
			return items
	return null


static func _is_number(value: Variant) -> bool:
	return typeof(value) == TYPE_FLOAT or typeof(value) == TYPE_INT


static func _check(field: Dictionary, value: Variant, path: String, errors: PackedStringArray) -> Variant:
	# A missing key never reaches here (the object branch fills its default); JSON null does, and is a
	# type error below, as in the TypeScript validator.
	var kind: String = field["kind"]
	match kind:
		"number":
			if not _is_number(value) or not is_finite(float(value)):
				errors.append("%s: expected a number, got %s" % [path, _describe(value)])
				return float(field["default"])
			var x: float = float(value)
			if x < float(field["min"]) or x > float(field["max"]):
				errors.append("%s: %s is outside %s to %s" % [path, _num(x), _num(float(field["min"])), _num(float(field["max"]))])
				return float(field["default"])
			return RMath.snap(x)
		"int":
			if not _is_number(value) or not is_finite(float(value)) or float(value) != floor(float(value)):
				errors.append("%s: expected a whole number, got %s" % [path, _describe(value)])
				return int(field["default"])
			var n: float = float(value)
			if n < float(field["min"]) or n > float(field["max"]):
				errors.append("%s: %s is outside %d to %d" % [path, _num(n), int(field["min"]), int(field["max"])])
				return int(field["default"])
			return int(n)
		"enum":
			if typeof(value) != TYPE_STRING or not (field["values"] as Array).has(value):
				errors.append("%s: expected one of %s, got %s" % [path, ", ".join(PackedStringArray(field["values"])), _describe(value)])
				return String(field["default"])
			return String(value)
		"bool":
			if typeof(value) != TYPE_BOOL:
				errors.append("%s: expected true or false, got %s" % [path, _describe(value)])
				return bool(field["default"])
			return value
		"string":
			if typeof(value) != TYPE_STRING:
				errors.append("%s: expected text, got %s" % [path, _describe(value)])
				return String(field["default"])
			var s: String = value
			if s.length() > int(field["max_length"]):
				errors.append("%s: longer than %d characters" % [path, int(field["max_length"])])
				return String(field["default"])
			for i in s.length():
				if _is_unsafe_code(s.unicode_at(i)):
					errors.append("%s: contains control or bidirectional-override characters" % path)
					return String(field["default"])
			return s
		"const":
			var expected: Variant = field["value"]
			var same: bool = false
			if typeof(expected) == TYPE_STRING:
				same = typeof(value) == TYPE_STRING and value == expected
			else:
				same = _is_number(value) and float(value) == float(expected)
			if not same:
				if path == "version" and _is_number(value) and float(value) == floor(float(value)) and float(value) > float(expected):
					errors.append("version: this preset is version %d, newer than this renderer supports (%d); update Ronin Audio" % [int(value), int(expected)])
				else:
					errors.append("%s: expected %s, got %s" % [path, JSON.stringify(expected), _describe(value)])
			return expected
		"object":
			var shown: String = path if path != "" else "preset"
			if typeof(value) != TYPE_DICTIONARY:
				errors.append("%s: expected an object, got %s" % [shown, _describe(value)])
				return default_for(field)
			var dict: Dictionary = value
			var fields: Dictionary = field["fields"]
			for key: Variant in dict.keys():
				if typeof(key) != TYPE_STRING or not fields.has(key):
					errors.append("%s%s: unknown key" % [path + "." if path != "" else "", safe_text(str(key), 40)])
			var out := {}
			for key: String in field["order"]:
				var sub_path: String = path + "." + key if path != "" else key
				if dict.has(key):
					out[key] = _check(fields[key], dict[key], sub_path, errors)
				else:
					# "format" and "version" identify the file: they are required. Everything else has a default.
					if fields[key]["kind"] == "const":
						errors.append("%s: missing (expected %s)" % [sub_path, JSON.stringify(fields[key]["value"])])
					out[key] = default_for(fields[key])
			return out
		"array":
			if typeof(value) != TYPE_ARRAY:
				errors.append("%s: expected a list, got %s" % [path, _describe(value)])
				return default_for(field)
			var arr: Array = value
			if arr.size() < int(field["min_items"]) or arr.size() > int(field["max_items"]):
				errors.append("%s: needs %d to %d items, got %d" % [path, int(field["min_items"]), int(field["max_items"]), arr.size()])
				return default_for(field)
			var items := []
			for i in arr.size():
				items.append(_check(field["of"], arr[i], "%s[%d]" % [path, i], errors))
			return items
	errors.append("%s: unknown schema kind %s" % [path, kind])
	return null
