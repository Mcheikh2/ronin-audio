## Seeded random numbers, identical to src/core/prng.ts.
##
## xoshiro128** (Blackman and Vigna, public-domain reference algorithm) seeded through the lowbias32
## hash (Chris Wellons, public domain). GDScript ints are 64-bit; every product below stays under 2^63,
## and results are masked back to 32 bits.
extends RefCounted

const M32: int = 0xFFFFFFFF
const GOLDEN: int = 0x9E3779B9

var s0: int = 0
var s1: int = 0
var s2: int = 0
var s3: int = 0


## Low 32 bits of a * b for a, b in [0, 2^32), without 64-bit overflow.
static func mul32(a: int, b: int) -> int:
	return (a * (b & 0xFFFF) + (((a * (b >> 16)) & 0xFFFF) << 16)) & M32


static func hash32(input: int) -> int:
	var x: int = input & M32
	x = x ^ (x >> 16)
	x = mul32(x, 0x7FEB352D)
	x = x ^ (x >> 15)
	x = mul32(x, 0x846CA68B)
	x = x ^ (x >> 16)
	return x


static func _rotl(x: int, k: int) -> int:
	return ((x << k) & M32) | (x >> (32 - k))


func _init(seed: int = 0, stream: int = 0) -> void:
	var base: int = seed & M32
	s0 = hash32((base + (stream * 4 + 1) * GOLDEN) & M32)
	s1 = hash32((base + (stream * 4 + 2) * GOLDEN) & M32)
	s2 = hash32((base + (stream * 4 + 3) * GOLDEN) & M32)
	s3 = hash32((base + (stream * 4 + 4) * GOLDEN) & M32)
	if (s0 | s1 | s2 | s3) == 0:
		s0 = 1


func next_u32() -> int:
	var result: int = (_rotl((s1 * 5) & M32, 7) * 9) & M32
	var t: int = (s1 << 9) & M32
	s2 = s2 ^ s0
	s3 = s3 ^ s1
	s1 = s1 ^ s2
	s0 = s0 ^ s3
	s2 = s2 ^ t
	s3 = _rotl(s3, 11)
	return result


## Uniform in [0, 1): an exact multiple of 2^-32.
func next_float() -> float:
	return float(next_u32()) / 4294967296.0
