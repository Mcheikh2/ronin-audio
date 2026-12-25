## Unit tests of the GDScript runtime (headless):
##   godot --headless --path godot --quit-after 600 -s res://tests/run_tests.gd
## Exits 0 when every test passes, 1 otherwise. The bit-exact fixtures come from the TypeScript core
## (scripts/gen-godot-fixtures.ts); the whole-preset comparison is the parity test (scripts/parity.ts).
extends SceneTree

const RMath = preload("res://addons/ronin_audio/rmath.gd")
const RPrng = preload("res://addons/ronin_audio/rprng.gd")
const RLoudness = preload("res://addons/ronin_audio/rloudness.gd")
const RPreset = preload("res://addons/ronin_audio/rpreset.gd")
const RRender = preload("res://addons/ronin_audio/rrender.gd")
const Api = preload("res://addons/ronin_audio/ronin_audio.gd")

var _passed := 0
var _failed := 0
var _current := ""
var _fixture: Dictionary = {}


func _init() -> void:
	var text := FileAccess.get_file_as_string("res://tests/fixtures/core.json")
	_fixture = JSON.parse_string(text)
	var tests := [
		"test_constants", "test_sin2pi", "test_exp2", "test_log2", "test_tan_pi", "test_db_to_gain",
		"test_snap", "test_curve", "test_soft_clip", "test_k_weighting", "test_loudness",
		"test_loudness_correction", "test_rng", "test_hash32", "test_valid_presets_parse",
		"test_invalid_presets_are_refused", "test_newer_version_is_refused", "test_unsafe_text_is_refused",
		"test_byte_order_mark_is_ignored", "test_length_limit", "test_stream_format_and_loop",
		"test_bad_sample_rate", "test_load_stream_errors", "test_render_hygiene",
	]
	for name: String in tests:
		_current = name
		var before := _failed
		call(name)
		print(("PASS " if _failed == before else "FAIL ") + name)
	print("")
	print("%d passed, %d failed" % [_passed, _failed])
	quit(1 if _failed > 0 else 0)


func _check(ok: bool, message: String) -> void:
	if ok:
		_passed += 1
	else:
		_failed += 1
		printerr("  %s: %s" % [_current, message])


static func from_hex(h: String) -> float:
	var bytes := PackedByteArray()
	bytes.resize(8)
	bytes.encode_u32(0, h.substr(8, 8).hex_to_int())
	bytes.encode_u32(4, h.substr(0, 8).hex_to_int())
	return bytes.decode_double(0)


static func to_hex(x: float) -> String:
	var bytes := PackedByteArray()
	bytes.resize(8)
	bytes.encode_double(0, x)
	return "%08x%08x" % [bytes.decode_u32(4), bytes.decode_u32(0)]


func _check_cases(key: String, f: Callable) -> void:
	var cases: Array = _fixture[key]
	var bad := 0
	for c: Array in cases:
		var got: String = to_hex(f.call(from_hex(c[0])))
		if got != c[1]:
			bad += 1
			if bad <= 3:
				_check(false, "%s(%s) = %s, expected %s" % [key, c[0], got, c[1]])
	_check(bad == 0, "%d of %d %s cases differ" % [bad, cases.size(), key])


func test_constants() -> void:
	var c: Dictionary = _fixture["constants"]
	_check(to_hex(RMath.TWO_PI) == c["TWO_PI"], "TWO_PI bits " + to_hex(RMath.TWO_PI))
	_check(to_hex(RMath.LN2) == c["LN2"], "LN2 bits " + to_hex(RMath.LN2))
	_check(to_hex(RMath.LOG2E) == c["LOG2E"], "LOG2E bits " + to_hex(RMath.LOG2E))
	_check(to_hex(RMath.LOG2_10) == c["LOG2_10"], "LOG2_10 bits " + to_hex(RMath.LOG2_10))
	_check(to_hex(RMath.SQRT2) == c["SQRT2"], "SQRT2 bits " + to_hex(RMath.SQRT2))
	_check(to_hex(RMath.DB_TO_LOG2) == c["DB_TO_LOG2"], "DB_TO_LOG2 bits " + to_hex(RMath.DB_TO_LOG2))
	_check(to_hex(RMath.LOG2_TO_DB) == c["LOG2_TO_DB"], "LOG2_TO_DB bits " + to_hex(RMath.LOG2_TO_DB))
	_check(RMath.TWO_PI == TAU, "TWO_PI equals the engine's TAU")


func test_sin2pi() -> void:
	_check_cases("sin2pi", RMath.sin2pi)


func test_exp2() -> void:
	_check_cases("exp2", RMath.exp2)


func test_log2() -> void:
	_check_cases("log2", RMath.log2)


func test_tan_pi() -> void:
	_check_cases("tanPi", RMath.tan_pi)


func test_db_to_gain() -> void:
	_check_cases("dbToGain", RMath.db_to_gain)


func test_snap() -> void:
	_check_cases("snap", RMath.snap)


func test_curve() -> void:
	var bad := 0
	for c: Array in _fixture["curve"]:
		var parts: PackedStringArray = String(c[0]).split(":")
		var r: float = RMath.curve_ratio(from_hex(parts[0]))
		if to_hex(RMath.curve(from_hex(parts[1]), r)) != c[1]:
			bad += 1
	_check(bad == 0, "%d curve cases differ" % bad)


func test_soft_clip() -> void:
	_check_cases("softClip", RMath.soft_clip)


func test_k_weighting() -> void:
	for fs: String in ["44100", "48000"]:
		var got: PackedFloat64Array = RLoudness.k_weighting(float(fs))
		var expected: Array = _fixture["kWeighting"][fs]
		for i in 10:
			_check(to_hex(got[i]) == expected[i], "K-weighting %s coefficient %d: %s, expected %s" % [fs, i, to_hex(got[i]), expected[i]])


func test_loudness() -> void:
	for spec: Array in [["short", 0.3], ["long", 1.3]]:
		for fs: int in [44100, 48000]:
			var n: int = int(floor(float(spec[1]) * float(fs)))
			var x := PackedFloat64Array()
			x.resize(n)
			for i in n:
				x[i] = RMath.sin2pi((1000.0 * float(i)) / float(fs)) * (1.0 - float(i) / float(n)) * 0.5 + float(i % 100) / 1000.0
			var key := "%s-%d" % [spec[0], fs]
			var got := to_hex(RLoudness.loudness(x, fs))
			_check(got == _fixture["loudness"][key], "loudness %s: %s, expected %s" % [key, got, _fixture["loudness"][key]])


func test_loudness_correction() -> void:
	# The quiet sines of tests/unit/quality.test.ts: the gain moves quiet blocks across the absolute gate, so it
	# is measured again (0.1.0 landed 1.3 dB low at -30 dB and left the -48 dB sine near silence).
	for spec: Array in [[-30.0, 44100], [-30.0, 48000], [-48.0, 48000]]:
		var db: float = spec[0]
		var fs: int = spec[1]
		var p: Dictionary = Api.parse_preset({"format": "ronin-audio-preset", "version": 1, "voices": [{"wave": "sine", "freq": 440.0, "gain": db, "env": {"attack": 0.01, "decay": 0.1, "sustain": 0.5, "sustainTime": 0.3, "release": 0.2}}], "master": {"gain": db}})["preset"]
		var rendered: Dictionary = RRender.render(p, fs)
		var key := "sine%ddB-%d" % [int(db), fs]
		var got := to_hex(rendered["norm_gain"])
		_check(got == _fixture["loudnessGain"][key], "gain of %s: %s, expected %s" % [key, got, _fixture["loudnessGain"][key]])
		var lufs: float = RLoudness.loudness(rendered["samples"], fs)
		_check(absf(lufs + 18.0) < 0.01, "%s: %.3f LUFS" % [key, lufs])


func test_rng() -> void:
	var table: Dictionary = _fixture["rng"]
	for key: String in table.keys():
		var parts := key.split(":")
		var r := RPrng.new(int(parts[0]), int(parts[1]))
		var expected: Array = table[key]
		for i in expected.size():
			var v: int = r.next_u32()
			_check(v == int(expected[i]), "rng %s value %d: %d, expected %d" % [key, i, v, int(expected[i])])


func test_hash32() -> void:
	for pair: Array in _fixture["hash32"]:
		_check(RPrng.hash32(int(pair[0])) == int(pair[1]), "hash32(%d)" % int(pair[0]))


func _preset_files() -> PackedStringArray:
	var out := PackedStringArray()
	var root := "res://demo/presets"
	var dir := DirAccess.open(root)
	if dir == null:
		return out
	for category in dir.get_directories():
		var sub := DirAccess.open(root.path_join(category))
		for name in sub.get_files():
			if name.ends_with(".json"):
				out.append(root.path_join(category).path_join(name))
	return out


func test_valid_presets_parse() -> void:
	var files := _preset_files()
	_check(files.size() >= 50, "expected 50+ presets in res://demo/presets, found %d" % files.size())
	for path in files:
		var parsed: Dictionary = Api.parse_preset_text(FileAccess.get_file_as_string(path))
		_check(parsed["ok"], "%s: %s" % [path, str(parsed.get("errors", ""))])
	var minimal: Dictionary = Api.parse_preset({"format": "ronin-audio-preset", "version": 1})
	_check(minimal["ok"], "format and version alone give the default preset")
	_check(minimal["preset"]["voices"].size() == 1, "default preset has one voice")


func _refused(text: String, fragment: String) -> void:
	var parsed: Dictionary = Api.parse_preset_text(text)
	if parsed["ok"]:
		_check(false, "accepted: " + text.left(80))
		return
	var joined := " | ".join(parsed["errors"])
	_check(joined.contains(fragment), "errors for %s do not mention '%s': %s" % [text.left(60), fragment, joined])


func test_invalid_presets_are_refused() -> void:
	_refused("", "not valid JSON")
	_refused("{\"name\": \"cut", "not valid JSON")
	_refused("{\n\n\"name\" \"cut\"}", "not valid JSON (line 3:")
	_refused("[1, 2, 3]", "expected an object")
	_refused("{\"voices\": []}", "needs 1 to 3 items")
	_refused("{\"voices\": [{}, {}, {}, {}]}", "needs 1 to 3 items")
	_refused("{\"voices\": [{\"freq\": \"loud\"}]}", "expected a number")
	_refused("{\"voices\": [{\"freq\": 5}]}", "outside 20 to 20000")
	_refused("{\"voices\": [{\"freq\": 1e999}]}", "expected a number")
	_refused("{\"voices\": [{\"wave\": \"organ\"}]}", "expected one of")
	_refused("{\"voices\": [{\"frq\": 440}]}", "unknown key")
	_refused("{\"seed\": 1.5}", "whole number")
	_refused("{\"seed\": -1}", "outside")
	_refused("{\"format\": \"something-else\"}", "expected")
	_refused("{}", "format: missing")
	_refused("{\"format\": \"ronin-audio-preset\"}", "version: missing")
	_refused("{\"master\": {\"loop\": \"yes\"}}", "true or false")
	_refused("{\"voices\": [{\"arp\": {\"steps\": [0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16]}}]}", "needs 0 to 16 items")
	_refused("{\"voices\": [{\"env\": null}]}", "expected an object")
	var big := "{\"name\": \"" + "x".repeat(70000) + "\"}"
	_refused(big, "larger than")


func test_newer_version_is_refused() -> void:
	_refused("{\"format\": \"ronin-audio-preset\", \"version\": 2}", "newer than this renderer")


func test_unsafe_text_is_refused() -> void:
	_refused("{\"name\": \"bad\\u001b[31mred\"}", "control")
	_refused("{\"name\": \"evil\\u202e\"}", "control")
	_refused("{\"name\": \"" + "n".repeat(65) + "\"}", "longer than 64")
	_check(RPreset.safe_text("a\u001bb") == "a\\u001bb", "safe_text escapes ESC")


func test_byte_order_mark_is_ignored() -> void:
	var parsed: Dictionary = Api.parse_preset_text("\uFEFF{\"format\": \"ronin-audio-preset\", \"version\": 1}")
	_check(parsed["ok"], "a preset that starts with a byte order mark parses")


func test_length_limit() -> void:
	_refused("{\"format\": \"ronin-audio-preset\", \"version\": 1, \"voices\": [{\"env\": {\"attack\": 10, \"decay\": 10, \"sustainTime\": 15}}]}", "the limit is 30 s")


func test_stream_format_and_loop() -> void:
	var parsed: Dictionary = Api.parse_preset_text(FileAccess.get_file_as_string("res://demo/presets/ambience/wind-hollow.json"))
	_check(parsed["ok"], "wind hollow parses")
	var rendered: Dictionary = Api.render(parsed["preset"], 48000)
	var stream: AudioStreamWAV = Api.to_stream(rendered)
	_check(stream.format == AudioStreamWAV.FORMAT_16_BITS, "16-bit stream")
	_check(stream.mix_rate == 48000, "mix rate 48000")
	_check(not stream.stereo, "mono")
	_check(stream.loop_mode == AudioStreamWAV.LOOP_FORWARD, "looping preset loops forward")
	_check(stream.loop_begin == 0 and stream.loop_end == rendered["samples"].size(), "loop spans the whole stream")
	_check(stream.data.size() == rendered["samples"].size() * 2, "two bytes per sample")
	_check(is_equal_approx(stream.get_length(), rendered["samples"].size() / 48000.0), "stream length matches")
	var once: Dictionary = Api.parse_preset_text(FileAccess.get_file_as_string("res://demo/presets/ui/tick.json"))
	var tick: AudioStreamWAV = Api.to_stream(Api.render(once["preset"], 44100))
	_check(tick.loop_mode == AudioStreamWAV.LOOP_DISABLED, "one-shot preset does not loop")


func test_bad_sample_rate() -> void:
	var p: Dictionary = Api.parse_preset({"format": "ronin-audio-preset", "version": 1})["preset"]
	_check(Api.render(p, 7999).is_empty(), "7999 Hz refused")
	_check(Api.render(p, 192001).is_empty(), "192001 Hz refused")
	_check(not Api.render(p, 8000).is_empty(), "8000 Hz accepted")


func test_load_stream_errors() -> void:
	_check(Api.load_stream("res://tests/does-not-exist.json") == null, "missing file gives null")
	var path := OS.get_user_data_dir().path_join("too-big.json")
	var f := FileAccess.open(path, FileAccess.WRITE)
	f.store_string("{\"name\": \"" + "x".repeat(70000) + "\"}")
	f.close()
	_check(Api.load_stream(path) == null, "file over the size limit gives null")
	DirAccess.remove_absolute(path)
	var ok := Api.load_stream("res://demo/presets/pickup/coin-bright.json")
	_check(ok != null and ok.data.size() > 0, "a real preset file loads")


func test_render_hygiene() -> void:
	# Starts and ends at zero, nothing beyond the ceiling, for every preset (one-shots at 44.1 kHz).
	for path in _preset_files():
		var parsed: Dictionary = Api.parse_preset_text(FileAccess.get_file_as_string(path))
		if not parsed["ok"]:
			continue
		var r: Dictionary = Api.render(parsed["preset"], 44100)
		var x: PackedFloat64Array = r["samples"]
		var ceiling: float = RMath.db_to_gain(parsed["preset"]["master"]["ceiling"])
		var peak := 0.0
		for v in x:
			peak = maxf(peak, absf(v))
		_check(peak <= ceiling, "%s peak %f above ceiling" % [path, peak])
		if int(r["loop_end"]) < 0:
			_check(x[0] == 0.0 and x[x.size() - 1] == 0.0, "%s starts and ends at zero" % path)
