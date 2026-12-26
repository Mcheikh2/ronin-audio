## Ronin Audio runtime for Godot 4.5: render Ronin Audio presets (JSON) to AudioStreamWAV at runtime.
##
## The renderer is a GDScript port of the TypeScript core and produces the same samples, bit for bit,
## as the web tool and the CLI (measured by the parity test; see README.md).
##
##   var stream := RoninAudio.stream_from_text(FileAccess.get_file_as_string("res://sfx/laser.json"))
##   $AudioStreamPlayer.stream = stream
##   $AudioStreamPlayer.play()
##
## Rendering runs on the calling thread and takes far longer than in a browser (GDScript is
## interpreted): render at load time and keep the streams.
class_name RoninAudio
extends RefCounted

const RPreset = preload("rpreset.gd")
const RRender = preload("rrender.gd")

const VERSION := "0.3.1"
## Largest preset file load_preset() and load_stream() read, in bytes.
const MAX_FILE_BYTES: int = 65536


## Parse and validate preset JSON text.
## Returns {"ok": true, "preset": Dictionary} or {"ok": false, "errors": PackedStringArray}.
static func parse_preset_text(text: String) -> Dictionary:
	return RPreset.parse_text(text)


## Validate an already-parsed value (for example a Dictionary built in code).
static func parse_preset(value: Variant) -> Dictionary:
	return RPreset.parse(value)


## Render a validated preset. Returns {"samples": PackedFloat64Array (mono, -1..1), "sample_rate": int,
## "loop_end": int (-1 if the preset does not loop), "norm_gain": float}, or {} for a bad sample rate.
static func render(preset: Dictionary, sample_rate: int = 44100) -> Dictionary:
	if not RRender.check_sample_rate(sample_rate):
		push_error("RoninAudio: sample rate must be %d to %d, got %d" % [RRender.MIN_SAMPLE_RATE, RRender.MAX_SAMPLE_RATE, sample_rate])
		return {}
	return RRender.render(preset, sample_rate)


## Float samples to 16-bit little-endian PCM bytes (round half up of x * 32767, clamped), the same
## conversion as the TypeScript WAV encoder.
static func to_pcm16(samples: PackedFloat64Array) -> PackedByteArray:
	var bytes := PackedByteArray()
	bytes.resize(samples.size() * 2)
	for i in samples.size():
		var v: int = int(floor(samples[i] * 32767.0 + 0.5))
		if v > 32767:
			v = 32767
		if v < -32768:
			v = -32768
		bytes.encode_s16(i * 2, v)
	return bytes


## Wrap a render() result in an AudioStreamWAV (16-bit mono; forward loop for looping presets).
static func to_stream(rendered: Dictionary) -> AudioStreamWAV:
	var stream := AudioStreamWAV.new()
	stream.format = AudioStreamWAV.FORMAT_16_BITS
	stream.mix_rate = int(rendered["sample_rate"])
	stream.stereo = false
	stream.data = to_pcm16(rendered["samples"])
	var loop_end: int = int(rendered["loop_end"])
	if loop_end > 0:
		stream.loop_mode = AudioStreamWAV.LOOP_FORWARD
		stream.loop_begin = 0
		stream.loop_end = loop_end
	return stream


## Preset JSON text to a playable stream; null (with the reasons pushed as errors) if it is invalid.
static func stream_from_text(text: String, sample_rate: int = 44100) -> AudioStreamWAV:
	var parsed: Dictionary = parse_preset_text(text)
	if not parsed["ok"]:
		for message: String in parsed["errors"]:
			push_error("RoninAudio: " + message)
		return null
	var rendered: Dictionary = render(parsed["preset"], sample_rate)
	if rendered.is_empty():
		return null
	return to_stream(rendered)


## Read and validate a preset file (res://, user:// or an absolute path) the way the TypeScript CLI reads
## one: at most MAX_FILE_BYTES bytes, UTF-8 (an invalid sequence reads as U+FFFD), one byte order mark
## dropped. Returns {"ok": true, "preset": Dictionary} or {"ok": false, "errors": PackedStringArray}.
static func load_preset(path: String) -> Dictionary:
	var file := FileAccess.open(path, FileAccess.READ)
	if file == null:
		var err: Error = FileAccess.get_open_error()
		return {"ok": false, "errors": PackedStringArray(["cannot read: error %d (%s)" % [err, error_string(err)]])}
	var size: int = file.get_length()
	if size > MAX_FILE_BYTES:
		return {"ok": false, "errors": PackedStringArray(["larger than %d bytes" % MAX_FILE_BYTES])}
	return RPreset.parse_bytes(file.get_buffer(size))


## Load a preset file (res://, user:// or an absolute path) and render it; null (with the reasons pushed
## as errors) on any error.
static func load_stream(path: String, sample_rate: int = 44100) -> AudioStreamWAV:
	var parsed: Dictionary = load_preset(path)
	if not parsed["ok"]:
		for message: String in parsed["errors"]:
			push_error("RoninAudio: %s: %s" % [path, message])
		return null
	var rendered: Dictionary = render(parsed["preset"], sample_rate)
	if rendered.is_empty():
		return null
	return to_stream(rendered)
