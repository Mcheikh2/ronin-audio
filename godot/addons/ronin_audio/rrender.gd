## The deterministic renderer: a line-by-line port of src/core/render.ts.
##
## Change one, change the other, and run the parity test (npm run parity in the repository root),
## which compares this renderer's float64 output with the TypeScript renderer's on every preset.
## Small helpers are inlined in the sample loop for speed; their arithmetic is unchanged.
extends RefCounted

const RMath = preload("rmath.gd")
const RPrng = preload("rprng.gd")
const RLoudness = preload("rloudness.gd")
const RPreset = preload("rpreset.gd")
const Schema = preload("preset_schema.gd")

const CONTROL_BLOCK: int = 32
const MIN_SAMPLE_RATE: int = 8000
const MAX_SAMPLE_RATE: int = 192000
const MIN_ATTACK_SECONDS: float = 5.0 / 10000.0
const MIN_DECAY_SECONDS: float = 1.0 / 1000.0
const MIN_RELEASE_SECONDS: float = 1.0 / 1000.0
const DC_CUTOFF_HZ: float = 15.0
const FADE_IN_SECONDS: float = 1.0 / 1000.0
const FADE_OUT_SECONDS: float = 5.0 / 1000.0
const LOUDNESS_TOLERANCE_DB: float = 1.0 / 100.0
const LOUDNESS_PASSES: int = 4
const MAX_FREQ_RATIO: float = 45.0 / 100.0
const DUTY_MIN: float = 5.0 / 100.0
const DUTY_MAX: float = 95.0 / 100.0

const PINK_A0: float = 99765.0 / 100000.0
const PINK_B0: float = 990460.0 / 10000000.0
const PINK_A1: float = 963.0 / 1000.0
const PINK_B1: float = 2965164.0 / 10000000.0
const PINK_A2: float = 57.0 / 100.0
const PINK_B2: float = 10526913.0 / 10000000.0
const PINK_D: float = 1848.0 / 10000.0
const PINK_GAIN: float = 1.0 / 4.0
const BROWN_IN: float = 2.0 / 100.0
const BROWN_DIV: float = 102.0 / 100.0
const BROWN_GAIN: float = 7.0 / 2.0

const WAVE_SINE: int = 0
const WAVE_SQUARE: int = 1
const WAVE_SAW: int = 2
const WAVE_TRIANGLE: int = 3
const WAVE_NOISE: int = 4
const NOISE_WHITE: int = 0
const NOISE_PINK: int = 1
const NOISE_BROWN: int = 2
const NOISE_METAL: int = 3
const FILTER_NONE: int = 0
const FILTER_LOWPASS: int = 1
const FILTER_HIGHPASS: int = 2
const FILTER_BANDPASS: int = 3

const WAVES: Dictionary = {"sine": WAVE_SINE, "square": WAVE_SQUARE, "saw": WAVE_SAW, "triangle": WAVE_TRIANGLE, "noise": WAVE_NOISE}
const NOISES: Dictionary = {"white": NOISE_WHITE, "pink": NOISE_PINK, "brown": NOISE_BROWN, "metal": NOISE_METAL}
const FILTERS: Dictionary = {"none": FILTER_NONE, "lowpass": FILTER_LOWPASS, "highpass": FILTER_HIGHPASS, "bandpass": FILTER_BANDPASS}


static func check_sample_rate(sample_rate: int) -> bool:
	return sample_rate >= MIN_SAMPLE_RATE and sample_rate <= MAX_SAMPLE_RATE


## [start, attack, decay, hold, release] in samples.
static func _segments(v: Dictionary, fs: float) -> PackedInt64Array:
	var e: Dictionary = v["env"]
	var attack: int = RMath.seconds_to_samples(e["attack"], fs)
	var min_attack: int = RMath.seconds_to_samples(MIN_ATTACK_SECONDS, fs)
	if attack < min_attack:
		attack = min_attack
	var decay: int = RMath.seconds_to_samples(e["decay"], fs)
	var min_decay: int = RMath.seconds_to_samples(MIN_DECAY_SECONDS, fs)
	if decay < min_decay:
		decay = min_decay
	var release: int = RMath.seconds_to_samples(e["release"], fs)
	var min_release: int = RMath.seconds_to_samples(MIN_RELEASE_SECONDS, fs)
	if release < min_release:
		release = min_release
	return PackedInt64Array([RMath.seconds_to_samples(v["start"], fs), attack, decay, RMath.seconds_to_samples(e["sustainTime"], fs), release])


static func render_length(p: Dictionary, sample_rate: int) -> int:
	var fs: float = float(sample_rate)
	var longest: int = 0
	for v: Dictionary in p["voices"]:
		var s: PackedInt64Array = _segments(v, fs)
		var end: int = s[0] + s[1] + s[2] + s[3] + s[4]
		if end > longest:
			longest = end
	if not p["master"]["loop"]:
		var dl: Dictionary = p["fx"]["delay"]
		var repeats: int = RPreset.delay_repeats(dl["mix"], dl["feedback"])
		if repeats > 0:
			var d: int = RMath.seconds_to_samples(dl["time"], fs)
			if d < 1:
				d = 1
			longest = longest + repeats * d
	var limit: int = (int(Schema.MAX_SECONDS) + 1) * sample_rate
	if longest > limit:
		longest = limit
	return longest


static func _env_at(i: int, attack: int, decay: int, hold: int, release: int, sustain: float, r_a: float, r_d: float, r_r: float) -> float:
	if i < attack:
		return RMath.curve(float(i) / float(attack), r_a)
	var j: int = i - attack
	if j < decay:
		return 1.0 - (1.0 - sustain) * RMath.curve(float(j) / float(decay), r_d)
	j = j - decay
	if j < hold:
		return sustain
	j = j - hold
	if j < release:
		return sustain * (1.0 - RMath.curve(float(j) / float(release), r_r))
	return 0.0


@warning_ignore("integer_division")
static func _increment(i: int, fs: float, freq: float, max_freq: float, slide_st: float, slide_time: float, r_s: float,
		steps: PackedFloat64Array, step_len: int, arp_loop: bool, vib_depth: float, vib_rate: float, vib_delay: float) -> float:
	var t: float = float(i) / fs
	var st: float = 0.0
	if slide_time > 0.0 and slide_st != 0.0:
		var u: float = t / slide_time
		if u > 1.0:
			u = 1.0
		st = st + slide_st * RMath.curve(u, r_s)
	var step_count: int = steps.size()
	if step_count > 0:
		var s: int = i / step_len
		if arp_loop:
			s = s % step_count
		elif s > step_count - 1:
			s = step_count - 1
		st = st + steps[s]
	if vib_depth > 0.0 and vib_rate > 0.0 and t > vib_delay:
		st = st + vib_depth * RMath.sin2pi(vib_rate * (t - vib_delay))
	var f: float = freq * RMath.exp2(st / 12.0)
	if f > max_freq:
		f = max_freq
	return f / fs


static func _render_voice(v: Dictionary, index: int, seed: int, sample_rate: int, out: PackedFloat64Array) -> PackedFloat64Array:
	var fs: float = float(sample_rate)
	var seg: PackedInt64Array = _segments(v, fs)
	var offset: int = seg[0]
	var attack: int = seg[1]
	var decay: int = seg[2]
	var hold: int = seg[3]
	var release: int = seg[4]
	var length: int = attack + decay + hold + release
	var env: Dictionary = v["env"]
	var sustain: float = env["sustain"]
	var r_a: float = RMath.curve_ratio(env["attackCurve"])
	var r_d: float = RMath.curve_ratio(env["decayCurve"])
	var r_r: float = RMath.curve_ratio(env["releaseCurve"])
	var level: float = RMath.db_to_gain(v["gain"])

	var wave: int = WAVES[v["wave"]]
	var is_noise: bool = wave == WAVE_NOISE
	var max_freq: float = fs if is_noise else fs * MAX_FREQ_RATIO
	var freq: float = v["freq"]
	var slide: Dictionary = v["slide"]
	var slide_st: float = slide["semitones"]
	var slide_time: float = slide["time"]
	var r_s: float = RMath.curve_ratio(slide["curve"])
	var vib: Dictionary = v["vibrato"]
	var vib_depth: float = vib["depth"]
	var vib_rate: float = vib["rate"]
	var vib_delay: float = vib["delay"]
	var arp: Dictionary = v["arp"]
	var steps := PackedFloat64Array(arp["steps"])
	var step_len: int = RMath.seconds_to_samples(arp["stepTime"], fs)
	if step_len < 1:
		step_len = 1
	var arp_loop: bool = arp["loop"]

	var filt: Dictionary = v["filter"]
	var ftype: int = FILTERS[filt["type"]]
	var has_filter: bool = ftype != FILTER_NONE
	var cutoff: float = filt["cutoff"]
	var sweep: float = filt["sweep"]
	var env_amount: float = filt["envAmount"]
	var q: float = 0.5 * RMath.exp2(float(filt["resonance"]) * (RMath.LOG2_10 + 2.0))
	var k: float = 1.0 / q
	var max_cutoff: float = fs * MAX_FREQ_RATIO

	var duty0: float = v["duty"]
	var duty_sweep: float = v["dutySweep"]
	var noise_type: int = NOISES[v["noise"]]
	var rng := RPrng.new(seed, index + 1)

	var lfsr: int = (rng.next_u32() >> 17) | 1
	var held: float = 0.0
	if is_noise:
		if noise_type == NOISE_METAL:
			var bit0: int = (lfsr ^ (lfsr >> 6)) & 1
			lfsr = (lfsr >> 1) | (bit0 << 14)
			held = 1.0 if (lfsr & 1) == 1 else -1.0
		else:
			held = 2.0 * rng.next_float() - 1.0
	var pink0: float = 0.0
	var pink1: float = 0.0
	var pink2: float = 0.0
	var brown: float = 0.0

	var ic1: float = 0.0
	var ic2: float = 0.0
	var a1: float = 0.0
	var a2: float = 0.0
	var a3: float = 0.0

	var phase: float = 0.0
	var dt: float = 0.0
	var ddt: float = 0.0
	var duty: float = duty0
	var out_size: int = out.size()

	for i in length:
		if i % CONTROL_BLOCK == 0:
			var d0: float = _increment(i, fs, freq, max_freq, slide_st, slide_time, r_s, steps, step_len, arp_loop, vib_depth, vib_rate, vib_delay)
			var d1: float = _increment(i + CONTROL_BLOCK, fs, freq, max_freq, slide_st, slide_time, r_s, steps, step_len, arp_loop, vib_depth, vib_rate, vib_delay)
			dt = d0
			ddt = (d1 - d0) / float(CONTROL_BLOCK)
			if wave == WAVE_SQUARE:
				duty = duty0 + duty_sweep * (float(i) / fs)
				if duty < DUTY_MIN:
					duty = DUTY_MIN
				if duty > DUTY_MAX:
					duty = DUTY_MAX
			if has_filter:
				var fc: float = cutoff * RMath.exp2(sweep * (float(i) / fs) + env_amount * _env_at(i, attack, decay, hold, release, sustain, r_a, r_d, r_r))
				if fc < 20.0:
					fc = 20.0
				if fc > max_cutoff:
					fc = max_cutoff
				var g: float = RMath.tan_pi(fc / fs)
				a1 = 1.0 / (1.0 + g * (g + k))
				a2 = g * a1
				a3 = g * a2

		var y: float
		if wave == WAVE_SINE:
			y = RMath.sin2pi(phase)
		elif wave == WAVE_TRIANGLE:
			if phase < 0.25:
				y = 4.0 * phase
			elif phase < 0.75:
				y = 2.0 - 4.0 * phase
			else:
				y = 4.0 * phase - 4.0
		elif wave == WAVE_SAW:
			var b: float = 0.0
			if phase < dt:
				var bx: float = phase / dt
				b = bx + bx - bx * bx - 1.0
			elif phase > 1.0 - dt:
				var bx: float = (phase - 1.0) / dt
				b = bx * bx + bx + bx + 1.0
			y = 2.0 * phase - 1.0 - b
		elif wave == WAVE_SQUARE:
			var t2: float = phase - duty
			if t2 < 0.0:
				t2 = t2 + 1.0
			var b1: float = 0.0
			if phase < dt:
				var bx: float = phase / dt
				b1 = bx + bx - bx * bx - 1.0
			elif phase > 1.0 - dt:
				var bx: float = (phase - 1.0) / dt
				b1 = bx * bx + bx + bx + 1.0
			var b2: float = 0.0
			if t2 < dt:
				var bx: float = t2 / dt
				b2 = bx + bx - bx * bx - 1.0
			elif t2 > 1.0 - dt:
				var bx: float = (t2 - 1.0) / dt
				b2 = bx * bx + bx + bx + 1.0
			var naive: float = 1.0 if phase < duty else -1.0
			y = naive + b1 - b2 - (2.0 * duty - 1.0)
		else:
			if noise_type == NOISE_PINK:
				pink0 = PINK_A0 * pink0 + held * PINK_B0
				pink1 = PINK_A1 * pink1 + held * PINK_B1
				pink2 = PINK_A2 * pink2 + held * PINK_B2
				y = (pink0 + pink1 + pink2 + held * PINK_D) * PINK_GAIN
			elif noise_type == NOISE_BROWN:
				brown = (brown + BROWN_IN * held) / BROWN_DIV
				y = brown * BROWN_GAIN
			else:
				y = held

		phase = phase + dt
		if phase >= 1.0:
			phase = phase - 1.0
			if is_noise:
				if noise_type == NOISE_METAL:
					var bit: int = (lfsr ^ (lfsr >> 6)) & 1
					lfsr = (lfsr >> 1) | (bit << 14)
					held = 1.0 if (lfsr & 1) == 1 else -1.0
				else:
					held = 2.0 * rng.next_float() - 1.0
		dt = dt + ddt

		if has_filter:
			var v3: float = y - ic2
			var v1: float = a1 * ic1 + a2 * v3
			var v2: float = ic2 + a2 * ic1 + a3 * v3
			ic1 = 2.0 * v1 - ic1
			ic2 = 2.0 * v2 - ic2
			if ftype == FILTER_LOWPASS:
				y = v2
			elif ftype == FILTER_HIGHPASS:
				y = y - k * v1 - v2
			else:
				y = k * v1

		# Envelope (the arithmetic of _env_at, inlined).
		var e: float
		if i < attack:
			var t: float = float(i) / float(attack)
			e = (t * r_a) / (1.0 + (r_a - 1.0) * t)
		else:
			var j: int = i - attack
			if j < decay:
				var t: float = float(j) / float(decay)
				e = 1.0 - (1.0 - sustain) * ((t * r_d) / (1.0 + (r_d - 1.0) * t))
			else:
				j = j - decay
				if j < hold:
					e = sustain
				else:
					j = j - hold
					if j < release:
						var t: float = float(j) / float(release)
						e = sustain * (1.0 - ((t * r_r) / (1.0 + (r_r - 1.0) * t)))
					else:
						e = 0.0

		var at: int = offset + i
		if at < out_size:
			out[at] = out[at] + y * e * level
	return out


static func _apply_distortion(x: PackedFloat64Array, drive_db: float, mix: float) -> PackedFloat64Array:
	if not (mix > 0.0):
		return x
	var drive: float = RMath.db_to_gain(drive_db)
	var makeup: float = 1.0 / RMath.soft_clip(drive)
	var dry: float = 1.0 - mix
	for i in x.size():
		var s: float = x[i]
		x[i] = s * dry + RMath.soft_clip(s * drive) * makeup * mix
	return x


static func _apply_crush(x: PackedFloat64Array, bits: int, downsample: int) -> PackedFloat64Array:
	if bits >= 16 and downsample <= 1:
		return x
	var levels: float = RMath.pow2_int(bits - 1)
	var held: float = 0.0
	for i in x.size():
		if i % downsample == 0:
			held = x[i]
		var s: float = held
		if bits < 16:
			s = floor(s * levels + 0.5) / levels
		x[i] = s
	return x


static func _apply_delay(x: PackedFloat64Array, time: float, feedback: float, mix: float, fs: float) -> PackedFloat64Array:
	if not (mix > 0.0):
		return x
	var d: int = RMath.seconds_to_samples(time, fs)
	if d < 1:
		d = 1
	var buf := PackedFloat64Array()
	buf.resize(d)
	var idx: int = 0
	for i in x.size():
		var echo: float = buf[idx]
		var s: float = x[i]
		buf[idx] = s + feedback * echo
		x[i] = s + mix * echo
		idx = idx + 1
		if idx == d:
			idx = 0
	return x


static func _apply_gain(x: PackedFloat64Array, g: float) -> PackedFloat64Array:
	for i in x.size():
		x[i] = x[i] * g
	return x


static func _dc_block(x: PackedFloat64Array, fs: float) -> PackedFloat64Array:
	var r: float = 1.0 - (RMath.TWO_PI * DC_CUTOFF_HZ) / fs
	var x_prev: float = 0.0
	var y_prev: float = 0.0
	for i in x.size():
		var s: float = x[i]
		var y: float = s - x_prev + r * y_prev
		x_prev = s
		y_prev = y
		x[i] = y
	return x


@warning_ignore("integer_division")
static func _fades(x: PackedFloat64Array, fs: float) -> PackedFloat64Array:
	var n: int = x.size()
	var fin: int = RMath.seconds_to_samples(FADE_IN_SECONDS, fs)
	var fout: int = RMath.seconds_to_samples(FADE_OUT_SECONDS, fs)
	var quarter: int = n / 4
	if fin > quarter:
		fin = quarter
	if fout > quarter:
		fout = quarter
	for i in fin:
		x[i] = x[i] * RMath.smoothstep(float(i) / float(fin))
	for i in fout:
		x[n - 1 - i] = x[n - 1 - i] * RMath.smoothstep(float(i) / float(fout))
	if n > 0:
		x[0] = 0.0
		x[n - 1] = 0.0
	return x


static func _loop_crossfade(x: PackedFloat64Array, fade: int) -> PackedFloat64Array:
	var n: int = x.size() - fade
	var out := x.slice(0, n)
	for i in fade:
		var t: float = float(i) / float(fade)
		var fade_in: float = RMath.sin2pi(0.25 * t)
		var fade_out: float = RMath.sin2pi(0.25 * (1.0 - t))
		out[i] = x[i] * fade_in + x[n + i] * fade_out
	return out


static func _peak_of(x: PackedFloat64Array) -> float:
	var peak: float = 0.0
	for i in x.size():
		var v: float = x[i]
		var a: float = -v if v < 0.0 else v
		if a > peak:
			peak = a
	return peak


## loudnessGain in render.ts: the first estimate (from all blocks when none passes the absolute gate),
## then up to three corrections measured at the new gain (the absolute gate does not move with the gain);
## the gain that came closest to the target wins.
static func _loudness_gain(blocks: PackedFloat64Array, target: float) -> float:
	var lufs: float = RLoudness.gated_loudness(blocks, 1.0)
	if not (lufs > -INF):
		lufs = RLoudness.ungated_loudness(blocks)
	if not (lufs > -INF):
		return 1.0
	var gain: float = RMath.db_to_gain(target - lufs)
	var best: float = gain
	var best_miss: float = INF
	for _attempt in LOUDNESS_PASSES:
		var after: float = RLoudness.gated_loudness(blocks, gain * gain)
		if not (after > -INF):
			break
		var miss: float = absf(target - after)
		if miss < best_miss:
			best = gain
			best_miss = miss
		if miss <= LOUDNESS_TOLERANCE_DB:
			break
		gain = gain * RMath.db_to_gain(target - after)
	return best


## Render a normalised preset (from RPreset.parse). Returns
## {"samples": PackedFloat64Array, "sample_rate": int, "loop_end": int (-1 when not looping), "norm_gain": float}.
@warning_ignore("integer_division")
static func render(p: Dictionary, sample_rate: int) -> Dictionary:
	assert(check_sample_rate(sample_rate), "sample rate out of range")
	var fs: float = float(sample_rate)
	var total: int = render_length(p, sample_rate)
	var x := PackedFloat64Array()
	x.resize(total)
	var voices: Array = p["voices"]
	var seed: int = int(p["seed"])
	for i in voices.size():
		x = _render_voice(voices[i], i, seed, sample_rate, x)

	var fx: Dictionary = p["fx"]
	var master: Dictionary = p["master"]
	x = _apply_distortion(x, fx["distortion"]["drive"], fx["distortion"]["mix"])
	x = _apply_crush(x, int(fx["crush"]["bits"]), int(fx["crush"]["downsample"]))
	if not master["loop"]:
		x = _apply_delay(x, fx["delay"]["time"], fx["delay"]["feedback"], fx["delay"]["mix"], fs)
	if float(master["gain"]) != 0.0:
		x = _apply_gain(x, RMath.db_to_gain(master["gain"]))
	x = _dc_block(x, fs)

	var loop_end: int = -1
	if master["loop"]:
		var fade: int = RMath.seconds_to_samples(master["crossfade"], fs)
		var half: int = total / 2
		if fade > half:
			fade = half
		if fade < 1:
			fade = 1
		x = _loop_crossfade(x, fade)
		loop_end = x.size()
	else:
		x = _fades(x, fs)

	var peak: float = _peak_of(x)
	var gain: float = 1.0
	if peak > 0.0:
		var mode: String = master["normalize"]
		if mode == "peak":
			gain = RMath.db_to_gain(master["target"]) / peak
		elif mode == "loudness":
			gain = _loudness_gain(RLoudness.loudness_blocks(x, sample_rate), float(master["target"]))
		var ceiling: float = RMath.db_to_gain(master["ceiling"])
		if peak * gain > ceiling:
			gain = ceiling / peak
		if gain != 1.0:
			x = _apply_gain(x, gain)
	return {"samples": x, "sample_rate": sample_rate, "loop_end": loop_end, "norm_gain": gain}
