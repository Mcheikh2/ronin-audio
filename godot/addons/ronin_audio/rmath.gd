## Deterministic math for the Ronin Audio render path.
##
## A line-by-line port of src/core/dmath.ts. Only +, -, *, /, floor, sqrt and comparisons are used,
## which IEEE-754 defines exactly, so every value matches the TypeScript renderer bit for bit.
## Never replace these with sin(), exp(), pow() or log(): those come from the platform's C library
## and differ between systems. tests/run_tests.gd checks the bits of every constant and function.
extends RefCounted

# Constants as an integer mantissa over a power of two, both converted from integer literals (exact).
# Never write them as decimals or as "N.0": Godot parses a 17-digit decimal literal with rounding
# (measured: 7480317065143153.0 became ...154), while integer literals are exact below 2^53.
const TWO_PI: float = float(884279719003555) / float(140737488355328)
const LN2: float = float(6243314768165359) / float(9007199254740992)
const LOG2E: float = float(3248660424278399) / float(2251799813685248)
const LOG2_10: float = float(7480317065143153) / float(2251799813685248)
const DB_TO_LOG2: float = LOG2_10 / 20.0
const LOG2_TO_DB: float = 20.0 / LOG2_10

const S3: float = -1.0 / 6.0
const S5: float = 1.0 / 120.0
const S7: float = -1.0 / 5040.0
const S9: float = 1.0 / 362880.0
const S11: float = -1.0 / 39916800.0
const S13: float = 1.0 / 6227020800.0
const S15: float = -1.0 / 1307674368000.0
const S17: float = 1.0 / 355687428096000.0

const E2: float = 1.0 / 2.0
const E3: float = 1.0 / 6.0
const E4: float = 1.0 / 24.0
const E5: float = 1.0 / 120.0
const E6: float = 1.0 / 720.0
const E7: float = 1.0 / 5040.0
const E8: float = 1.0 / 40320.0
const E9: float = 1.0 / 362880.0
const E10: float = 1.0 / 3628800.0
const E11: float = 1.0 / 39916800.0

const L3: float = 1.0 / 3.0
const L5: float = 1.0 / 5.0
const L7: float = 1.0 / 7.0
const L9: float = 1.0 / 9.0
const L11: float = 1.0 / 11.0
const L13: float = 1.0 / 13.0
const L15: float = 1.0 / 15.0
const L17: float = 1.0 / 17.0

const EXP2_LIMIT: int = 64
const GRID: float = 10000.0

static var SQRT2: float = sqrt(2.0)
static var POW2: PackedFloat64Array = _make_pow2()


static func _make_pow2() -> PackedFloat64Array:
	var table := PackedFloat64Array()
	table.resize(2 * EXP2_LIMIT + 1)
	table[EXP2_LIMIT] = 1.0
	for n in range(1, EXP2_LIMIT + 1):
		table[EXP2_LIMIT + n] = table[EXP2_LIMIT + n - 1] * 2.0
		table[EXP2_LIMIT - n] = table[EXP2_LIMIT - n + 1] * 0.5
	return table


static func pow2_int(n: int) -> float:
	return POW2[n + EXP2_LIMIT]


## sin(2 * pi * x) for any finite x (a phase in cycles).
static func sin2pi(x: float) -> float:
	var p: float = x - floor(x)
	var t: float
	if p < 0.25:
		t = p
	elif p < 0.75:
		t = 0.5 - p
	else:
		t = p - 1.0
	var u: float = t * TWO_PI
	var u2: float = u * u
	return u * (1.0 + u2 * (S3 + u2 * (S5 + u2 * (S7 + u2 * (S9 + u2 * (S11 + u2 * (S13 + u2 * (S15 + u2 * S17))))))))


static func cos2pi(x: float) -> float:
	return sin2pi(x + 0.25)


## tan(pi * x) for x in [0, 0.49].
static func tan_pi(x: float) -> float:
	var h: float = x * 0.5
	return sin2pi(h) / cos2pi(h)


## 2^x, x clamped to [-64, 64].
static func exp2(x: float) -> float:
	var v: float = x
	if v > EXP2_LIMIT:
		v = EXP2_LIMIT
	if v < -EXP2_LIMIT:
		v = -EXP2_LIMIT
	var nf: float = floor(v + 0.5)
	var f: float = v - nf
	var y: float = f * LN2
	var p: float = 1.0 + y * (1.0 + y * (E2 + y * (E3 + y * (E4 + y * (E5 + y * (E6 + y * (E7 + y * (E8 + y * (E9 + y * (E10 + y * E11))))))))))
	return p * POW2[int(nf) + EXP2_LIMIT]


## log2(x) for x > 0; -INF otherwise.
static func log2(x: float) -> float:
	if not (x > 0.0):
		return -INF
	var e: float = 0.0
	var m: float = x
	while m >= 2.0:
		m = m * 0.5
		e = e + 1.0
	while m < 1.0:
		m = m * 2.0
		e = e - 1.0
	if m > SQRT2:
		m = m * 0.5
		e = e + 1.0
	var z: float = (m - 1.0) / (m + 1.0)
	var z2: float = z * z
	var s: float = z * (1.0 + z2 * (L3 + z2 * (L5 + z2 * (L7 + z2 * (L9 + z2 * (L11 + z2 * (L13 + z2 * (L15 + z2 * L17))))))))
	return e + 2.0 * s * LOG2E


static func db_to_gain(db: float) -> float:
	return exp2(db * DB_TO_LOG2)


static func gain_to_db(g: float) -> float:
	if not (g > 0.0):
		return -INF
	return log2(g) * LOG2_TO_DB


static func seconds_to_samples(seconds: float, sample_rate: float) -> int:
	return int(floor(seconds * sample_rate + 0.5))


static func snap(x: float) -> float:
	return floor(x * GRID + 0.5) / GRID


static func smoothstep(t: float) -> float:
	return t * t * (3.0 - 2.0 * t)


static func curve_ratio(c: float) -> float:
	return exp2(c * 4.0)


static func curve(t: float, r: float) -> float:
	return (t * r) / (1.0 + (r - 1.0) * t)


static func soft_clip(x: float) -> float:
	if x <= -3.0:
		return -1.0
	if x >= 3.0:
		return 1.0
	var x2: float = x * x
	return (x * (27.0 + x2)) / (27.0 + 9.0 * x2)
