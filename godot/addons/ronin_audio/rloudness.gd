## BS.1770-style loudness of a mono signal: a line-by-line port of src/core/loudness.ts.
## K-weighting by the bilinear transform from analog parameters; 400 ms blocks, 100 ms step,
## absolute gate -70 LUFS, relative gate -10 LU; a sound shorter than one block is one block.
extends RefCounted

const RMath = preload("rmath.gd")

const SHELF_F0: float = float(924675233223881) / float(549755813888)
const SHELF_GAIN_DB: float = float(9006847645147267) / float(2251799813685248)
const SHELF_Q: float = float(1592417066819035) / float(2251799813685248)
const SHELF_VB_EXP: float = float(9001196391567245) / float(18014398509481984)
const HP_F0: float = float(335443149271215) / float(8796093022208)
const HP_Q: float = float(1126636329427599) / float(2251799813685248)
const LUFS_OFFSET: float = -691.0 / 1000.0


## [shelf b0, b1, b2, a1, a2, highpass b0, b1, b2, a1, a2]
static func k_weighting(sample_rate: float) -> PackedFloat64Array:
	var k: float = RMath.tan_pi(SHELF_F0 / sample_rate)
	var vh: float = RMath.db_to_gain(SHELF_GAIN_DB)
	var vb: float = RMath.exp2(RMath.log2(vh) * SHELF_VB_EXP)
	var a0: float = 1.0 + k / SHELF_Q + k * k
	var c := PackedFloat64Array()
	c.resize(10)
	c[0] = (vh + (vb * k) / SHELF_Q + k * k) / a0
	c[1] = (2.0 * (k * k - vh)) / a0
	c[2] = (vh - (vb * k) / SHELF_Q + k * k) / a0
	c[3] = (2.0 * (k * k - 1.0)) / a0
	c[4] = (1.0 - k / SHELF_Q + k * k) / a0
	k = RMath.tan_pi(HP_F0 / sample_rate)
	a0 = 1.0 + k / HP_Q + k * k
	c[5] = 1.0
	c[6] = -2.0
	c[7] = 1.0
	c[8] = (2.0 * (k * k - 1.0)) / a0
	c[9] = (1.0 - k / HP_Q + k * k) / a0
	return c


static func _k_weighted_squares(x: PackedFloat64Array, sample_rate: float) -> PackedFloat64Array:
	var c: PackedFloat64Array = k_weighting(sample_rate)
	var sb0: float = c[0]
	var sb1: float = c[1]
	var sb2: float = c[2]
	var sa1: float = c[3]
	var sa2: float = c[4]
	var hb0: float = c[5]
	var hb1: float = c[6]
	var hb2: float = c[7]
	var ha1: float = c[8]
	var ha2: float = c[9]
	var n: int = x.size()
	var out := PackedFloat64Array()
	out.resize(n)
	var sx1: float = 0.0
	var sx2: float = 0.0
	var sy1: float = 0.0
	var sy2: float = 0.0
	var hy1: float = 0.0
	var hy2: float = 0.0
	for i in n:
		var xi: float = x[i]
		var y: float = sb0 * xi + sb1 * sx1 + sb2 * sx2 - sa1 * sy1 - sa2 * sy2
		sx2 = sx1
		sx1 = xi
		var z: float = hb0 * y + hb1 * sy1 + hb2 * sy2 - ha1 * hy1 - ha2 * hy2
		sy2 = sy1
		sy1 = y
		hy2 = hy1
		hy1 = z
		out[i] = z * z
	return out


## Mean squares of the K-weighted 400 ms blocks (100 ms step), or a single block over the whole sound
## when it is shorter than one block. Empty for an empty signal.
@warning_ignore("integer_division")
static func loudness_blocks(x: PackedFloat64Array, sample_rate: int) -> PackedFloat64Array:
	var blocks := PackedFloat64Array()
	var n: int = x.size()
	if n == 0:
		return blocks
	var fs: float = float(sample_rate)
	var sq: PackedFloat64Array = _k_weighted_squares(x, fs)
	var step: int = RMath.seconds_to_samples(1.0 / 10.0, fs)
	var block: int = step * 4
	if n < block:
		var sum: float = 0.0
		for i in n:
			sum = sum + sq[i]
		blocks.append(sum / float(n))
		return blocks
	var steps: int = n / step
	var sub := PackedFloat64Array()
	sub.resize(steps)
	for k in steps:
		var s: float = 0.0
		var from: int = k * step
		for i in range(from, from + step):
			s = s + sq[i]
		sub[k] = s
	blocks.resize(steps - 3)
	for j in steps - 3:
		blocks[j] = (sub[j] + sub[j + 1] + sub[j + 2] + sub[j + 3]) / float(block)
	return blocks


## Gated loudness in LUFS of blocks from loudness_blocks, each multiplied by power (the square of a gain
## the signal would get; 1.0 measures the signal as it is), or -INF when nothing passes the absolute gate.
static func gated_loudness(blocks: PackedFloat64Array, power: float) -> float:
	var abs_gate: float = RMath.exp2(((-70.0 - LUFS_OFFSET) / 10.0) * RMath.LOG2_10)
	var gated_sum: float = 0.0
	var gated_count: int = 0
	for j in blocks.size():
		var z: float = blocks[j] * power
		if z > abs_gate:
			gated_sum = gated_sum + z
			gated_count = gated_count + 1
	if gated_count == 0:
		return -INF
	var rel_gate: float = gated_sum / float(gated_count) / 10.0
	var total: float = 0.0
	var count: int = 0
	for j in blocks.size():
		var zj: float = blocks[j] * power
		if zj > abs_gate and zj > rel_gate:
			total = total + zj
			count = count + 1
	if count == 0:
		return -INF
	return LUFS_OFFSET + (10.0 * RMath.log2(total / float(count))) / RMath.LOG2_10


## Loudness in LUFS of the mean of all blocks, without the gates, or -INF for digital silence.
## Normalisation starts from it when nothing passes the absolute gate at the sound's own level.
static func ungated_loudness(blocks: PackedFloat64Array) -> float:
	var total: float = 0.0
	for j in blocks.size():
		total = total + blocks[j]
	if not (total > 0.0):
		return -INF
	return LUFS_OFFSET + (10.0 * RMath.log2(total / float(blocks.size()))) / RMath.LOG2_10


## Loudness in LUFS, or -INF when nothing passes the absolute gate.
static func loudness(x: PackedFloat64Array, sample_rate: int) -> float:
	return gated_loudness(loudness_blocks(x, sample_rate), 1.0)
