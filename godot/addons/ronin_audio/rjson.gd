## Strict JSON reader for preset files: the grammar of RFC 8259 exactly as JavaScript's JSON.parse
## reads it, so the Godot runtime accepts and refuses the same texts as the TypeScript validator.
##
## Godot's own JSON parser is lenient in ways JSON.parse is not: it accepts trailing commas, treats any
## control character as white space, reads numbers such as 01, 1. and -.5, lets raw tabs and line breaks
## into strings, reads a \u0000 escape as U+FFFD, and its decimal-to-binary conversion is not correctly
## rounded (7.038531e-26 comes out one unit in the last place low, and numbers below 2.2250738585072014e-308
## become 0). This reader refuses all of those, and converts numbers with correct rounding (round half to
## even), as JSON.parse does, so both runtimes see the same doubles.
##
## Differences that remain are where Godot cannot hold the value at all; each is refused here, and
## JSON.parse's result is refused by the preset validator anyway, so the decision is the same:
## * a \u0000 escape (a Godot String cannot hold U+0000);
## * a lone UTF-16 surrogate such as \ud800 (not a character);
## * nesting deeper than MAX_DEPTH (a preset nests at most 5 levels deep).
extends RefCounted

## Deepest nesting of arrays and objects accepted. A valid preset nests 5 levels deep.
const MAX_DEPTH: int = 64
## Significant digits kept for the exact conversion; the rest only says whether they were all zero.
## 768 digits are enough to round any decimal number correctly to a double.
const MAX_DIGITS: int = 800
const _LIMB_BITS: int = 24
const _LIMB: int = 1 << 24
const _LIMB_MASK: int = (1 << 24) - 1

## Parse JSON text. Returns {"ok": true, "value": Variant} or
## {"ok": false, "error": String, "line": int, "column": int} (both counted from 1).
## Numbers come back as float, objects as Dictionary (a repeated key keeps its first place and its last
## value, as in JSON.parse), arrays as Array.
static func parse(text: String) -> Dictionary:
	var reader := Reader.new()
	return reader.run(text)


## The double nearest to (-1 if negative) * digits * 10^exponent, ties to even, as JSON.parse gives it.
## digits is a string of decimal digits (leading and trailing zeros allowed).
static func decimal_to_double(negative: bool, digits: String, exponent: int) -> float:
	return Reader.decimal_to_double(negative, digits, exponent)


## The reader keeps its position in an instance, so parse() itself holds no shared state and several
## threads may read presets at once.
class Reader:
	extends RefCounted

	var _t: String = ""
	var _n: int = 0
	var _i: int = 0
	var _error: String = ""
	var _error_at: int = 0

	func run(text: String) -> Dictionary:
		_t = text
		_n = text.length()
		_i = 0
		_error = ""
		_skip_ws()
		var value: Variant = _value(0)
		if _error == "":
			_skip_ws()
			if _i < _n:
				_fail("unexpected %s after the JSON value" % _describe_at(_i))
		if _error != "":
			var line := 1
			var col := 1
			for k in mini(_error_at, _n):
				if _t.unicode_at(k) == 10:
					line += 1
					col = 1
				else:
					col += 1
			return {"ok": false, "error": _error, "line": line, "column": col}
		return {"ok": true, "value": value}


	func _fail(message: String, at: int = -1) -> void:
		if _error == "":
			_error = message
			_error_at = _i if at < 0 else at


	func _describe_at(k: int) -> String:
		if k >= _n:
			return "end of text"
		var c := _t.unicode_at(k)
		if c < 0x20 or c == 0x7F or (c >= 0x80 and c <= 0x9F):
			return "control character U+%04X" % c
		if c == 0xFEFF:
			return "byte order mark U+FEFF"
		return "character '%s'" % _t[k]


	func _skip_ws() -> void:
		while _i < _n:
			var c := _t.unicode_at(_i)
			if c == 0x20 or c == 0x0A or c == 0x0D or c == 0x09:
				_i += 1
			else:
				return


	func _value(depth: int) -> Variant:
		if _i >= _n:
			_fail("unexpected end of text")
			return null
		var c := _t.unicode_at(_i)
		match c:
			0x7B:  # {
				return _object(depth + 1)
			0x5B:  # [
				return _array(depth + 1)
			0x22:  # "
				return _string()
			0x74:  # t
				return _literal("true", true)
			0x66:  # f
				return _literal("false", false)
			0x6E:  # n
				return _literal("null", null)
		if c == 0x2D or (c >= 0x30 and c <= 0x39):
			return _number()
		_fail("unexpected %s" % _describe_at(_i))
		return null


	func _literal(word: String, value: Variant) -> Variant:
		if _t.substr(_i, word.length()) == word:
			_i += word.length()
			return value
		_fail("unexpected %s" % _describe_at(_i))
		return null


	func _object(depth: int) -> Variant:
		if depth > MAX_DEPTH:
			_fail("nested more than %d levels deep" % MAX_DEPTH)
			return null
		var out := {}
		_i += 1
		_skip_ws()
		if _i < _n and _t.unicode_at(_i) == 0x7D:
			_i += 1
			return out
		while true:
			if _i >= _n or _t.unicode_at(_i) != 0x22:
				_fail("expected a key in double quotes, found %s" % _describe_at(_i))
				return null
			var key: Variant = _string()
			if _error != "":
				return null
			_skip_ws()
			if _i >= _n or _t.unicode_at(_i) != 0x3A:
				_fail("expected ':' after a key, found %s" % _describe_at(_i))
				return null
			_i += 1
			_skip_ws()
			var v: Variant = _value(depth)
			if _error != "":
				return null
			out[key] = v
			_skip_ws()
			if _i >= _n:
				_fail("unexpected end of text in an object")
				return null
			var c := _t.unicode_at(_i)
			if c == 0x2C:
				_i += 1
				_skip_ws()
				continue
			if c == 0x7D:
				_i += 1
				return out
			_fail("expected ',' or '}' in an object, found %s" % _describe_at(_i))
			return null
		return out


	func _array(depth: int) -> Variant:
		if depth > MAX_DEPTH:
			_fail("nested more than %d levels deep" % MAX_DEPTH)
			return null
		var out := []
		_i += 1
		_skip_ws()
		if _i < _n and _t.unicode_at(_i) == 0x5D:
			_i += 1
			return out
		while true:
			var v: Variant = _value(depth)
			if _error != "":
				return null
			out.append(v)
			_skip_ws()
			if _i >= _n:
				_fail("unexpected end of text in a list")
				return null
			var c := _t.unicode_at(_i)
			if c == 0x2C:
				_i += 1
				_skip_ws()
				continue
			if c == 0x5D:
				_i += 1
				return out
			_fail("expected ',' or ']' in a list, found %s" % _describe_at(_i))
			return null
		return out


	func _hex4(at: int) -> int:
		if at + 4 > _n:
			return -1
		var v := 0
		for k in 4:
			var c := _t.unicode_at(at + k)
			var d := -1
			if c >= 0x30 and c <= 0x39:
				d = c - 0x30
			elif c >= 0x41 and c <= 0x46:
				d = c - 0x41 + 10
			elif c >= 0x61 and c <= 0x66:
				d = c - 0x61 + 10
			if d < 0:
				return -1
			v = v * 16 + d
		return v


	func _string() -> Variant:
		var start_quote := _i
		_i += 1
		var parts := PackedStringArray()
		var run_start := _i
		while true:
			if _i >= _n:
				_fail("text that is never closed with '\"'", start_quote)
				return null
			var c := _t.unicode_at(_i)
			if c == 0x22:
				parts.append(_t.substr(run_start, _i - run_start))
				_i += 1
				return "".join(parts)
			if c < 0x20:
				_fail("control character U+%04X inside text (write it as an escape)" % c)
				return null
			if c != 0x5C:
				_i += 1
				continue
			parts.append(_t.substr(run_start, _i - run_start))
			var escape_at := _i
			_i += 1
			if _i >= _n:
				_fail("text that is never closed with '\"'", start_quote)
				return null
			var e := _t.unicode_at(_i)
			match e:
				0x22:
					parts.append("\"")
				0x5C:
					parts.append("\\")
				0x2F:
					parts.append("/")
				0x62:
					parts.append(String.chr(8))
				0x66:
					parts.append(String.chr(12))
				0x6E:
					parts.append("\n")
				0x72:
					parts.append("\r")
				0x74:
					parts.append("\t")
				0x75:
					var u := _hex4(_i + 1)
					if u < 0:
						_fail("\\u must be followed by four hexadecimal digits", escape_at)
						return null
					_i += 4
					if u == 0:
						_fail("the escape \\u0000 (a NUL character) is not allowed: Godot text cannot hold it", escape_at)
						return null
					if u >= 0xD800 and u <= 0xDBFF:
						var low := -1
						if _i + 2 < _n and _t.unicode_at(_i + 1) == 0x5C and _t.unicode_at(_i + 2) == 0x75:
							low = _hex4(_i + 3)
						if low < 0xDC00 or low > 0xDFFF:
							_fail("a lone UTF-16 surrogate \\u%04x is not a character" % u, escape_at)
							return null
						_i += 6
						u = 0x10000 + ((u - 0xD800) << 10) + (low - 0xDC00)
					elif u >= 0xDC00 and u <= 0xDFFF:
						_fail("a lone UTF-16 surrogate \\u%04x is not a character" % u, escape_at)
						return null
					parts.append(String.chr(u))
				_:
					_fail("unknown escape \\%s" % (_t[_i] if e >= 0x20 else "U+%04X" % e), escape_at)
					return null
			_i += 1
			run_start = _i
		return null


	func _digits_from(k: int) -> int:
		while k < _n:
			var c := _t.unicode_at(k)
			if c < 0x30 or c > 0x39:
				break
			k += 1
		return k


	func _number() -> Variant:
		var start := _i
		var negative := false
		if _t.unicode_at(_i) == 0x2D:
			negative = true
			_i += 1
		if _i >= _n or _t.unicode_at(_i) < 0x30 or _t.unicode_at(_i) > 0x39:
			_fail("no digit after the minus sign")
			return null
		var int_start := _i
		if _t.unicode_at(_i) == 0x30:
			_i += 1
			if _i < _n and _t.unicode_at(_i) >= 0x30 and _t.unicode_at(_i) <= 0x39:
				_fail("a number may not start with 0 followed by more digits", start)
				return null
		else:
			_i = _digits_from(_i)
		var int_digits := _t.substr(int_start, _i - int_start)
		var frac_digits := ""
		if _i < _n and _t.unicode_at(_i) == 0x2E:
			_i += 1
			var frac_start := _i
			_i = _digits_from(_i)
			if _i == frac_start:
				_fail("no digit after the decimal point")
				return null
			frac_digits = _t.substr(frac_start, _i - frac_start)
		var exponent := 0
		if _i < _n and (_t.unicode_at(_i) == 0x65 or _t.unicode_at(_i) == 0x45):
			_i += 1
			var exp_negative := false
			if _i < _n and (_t.unicode_at(_i) == 0x2B or _t.unicode_at(_i) == 0x2D):
				exp_negative = _t.unicode_at(_i) == 0x2D
				_i += 1
			var exp_start := _i
			_i = _digits_from(_i)
			if _i == exp_start:
				_fail("no digit in the exponent")
				return null
			for k in range(exp_start, _i):
				# Saturate: any exponent past a billion gives infinity or zero anyway.
				if exponent < 1000000000:
					exponent = exponent * 10 + (_t.unicode_at(k) - 0x30)
			if exp_negative:
				exponent = -exponent
		return decimal_to_double(negative, int_digits + frac_digits, exponent - frac_digits.length())


	# ------------------------------------------------------------------------------------------------
	# Decimal to binary with correct rounding

	static func _pow10(k: int) -> float:
		var p := 1.0
		for _j in k:
			p *= 10.0  # 1e0 to 1e22 are exact doubles, and so is each product of 10
		return p


	static func decimal_to_double(negative: bool, digits: String, exponent: int) -> float:
		var first := 0
		while first < digits.length() and digits.unicode_at(first) == 0x30:
			first += 1
		var last := digits.length()
		while last > first and digits.unicode_at(last - 1) == 0x30:
			last -= 1
		if first == last:
			# Negated at run time: GDScript folds the literal -0.0 into +0.0.
			var zero := 0.0
			return -zero if negative else zero
		exponent += digits.length() - last
		var d := digits.substr(first, last - first)
		var nd := d.length()
		var result: float
		if nd + exponent >= 310:
			result = INF  # at least 1e309
		elif nd + exponent <= -324:
			result = 0.0  # below 1e-324, less than half the smallest subnormal
		elif nd <= 15 and exponent >= -22 and exponent <= 22 + (15 - nd):
			# Fast path (Clinger): the digits and the power of ten are exact doubles, so one multiplication
			# or division rounds correctly.
			var m := float(d.to_int())
			if exponent < 0:
				result = m / _pow10(-exponent)
			elif exponent <= 22:
				result = m * _pow10(exponent)
			else:
				result = float(d.to_int() * int(_pow10(exponent - 22))) * _pow10(22)
		else:
			result = _exact(d, exponent)
		return -result if negative else result


	## Exact conversion with big integers, for numbers the fast path cannot take.
	static func _exact(d: String, exponent: int) -> float:
		if d.length() > MAX_DIGITS:
			var sticky := false
			for k in range(MAX_DIGITS, d.length()):
				if d.unicode_at(k) != 0x30:
					sticky = true
					break
			exponent += d.length() - MAX_DIGITS
			d = d.substr(0, MAX_DIGITS)
			if sticky:
				# A digit 1 below the kept ones keeps the value strictly between the same two neighbours.
				d += "1"
				exponent -= 1
		var u := _big_from_digits(d)
		var v := PackedInt64Array([1])
		if exponent >= 0:
			_big_mul_pow10(u, exponent)
		else:
			_big_mul_pow10(v, -exponent)
		# Find k with 2^52 <= u / (v * 2^k) < 2^53.
		var k := _big_bitlen(u) - _big_bitlen(v) - 53
		var num: PackedInt64Array
		var den: PackedInt64Array
		while true:
			num = u.duplicate()
			den = v.duplicate()
			if k >= 0:
				_big_shl(den, k)
			else:
				_big_shl(num, -k)
			var low := den.duplicate()
			_big_shl(low, 52)
			if _big_cmp(num, low) < 0:
				k -= 1
				continue
			var high := den.duplicate()
			_big_shl(high, 53)
			if _big_cmp(num, high) >= 0:
				k += 1
				continue
			break
		if k > 971:
			return INF
		if k < -1074:
			# Subnormal: the significand has fewer than 53 bits at the fixed smallest exponent.
			k = -1074
			num = u.duplicate()
			den = v.duplicate()
			_big_shl(num, 1074)
		# q = floor(num / den) (q < 2^53); the remainder stays in num.
		var q := _divide(num, den)
		_big_shl(num, 1)
		var c := _big_cmp(num, den)
		if c > 0 or (c == 0 and (q & 1) == 1):
			q += 1
			if q == 1 << 53:
				q = 1 << 52
				k += 1
				if k > 971:
					return INF
		var bits: int
		if q >= 1 << 52:
			bits = ((k + 1075) << 52) | (q - (1 << 52))
		else:
			bits = q  # subnormal (k is -1074)
		var bytes := PackedByteArray()
		bytes.resize(8)
		bytes.encode_s64(0, bits)
		return bytes.decode_double(0)


	## floor(a / b) for a quotient below 2^54; a is left holding the remainder. The quotient is estimated
	## from the top four limbs of each number in floating point (within 8 units: each of the five roundings
	## is at most 2^-53 relative) and corrected with exact arithmetic, one unit at a time.
	static func _divide(a: PackedInt64Array, b: PackedInt64Array) -> int:
		var limbs := (a.size() - mini(a.size(), 4)) - (b.size() - mini(b.size(), 4))
		var ratio := _top(a) / _top(b)
		for _j in absi(limbs):
			ratio = ratio * float(_LIMB) if limbs > 0 else ratio / float(_LIMB)  # exact: a power of two
		var q: int = clampi(int(ratio), 0, 1 << 54)
		var t := b.duplicate()
		_big_mul_int(t, q)
		var steps := 0
		while q > 0 and _big_cmp(t, a) > 0:
			if steps == 40:
				return _divide_bits(a, b)  # far off, which the bound above rules out: divide bit by bit
			_big_sub(t, b)
			q -= 1
			steps += 1
		_big_sub(a, t)
		while _big_cmp(a, b) >= 0:
			if steps == 40:
				return q + _divide_bits(a, b)
			_big_sub(a, b)
			q += 1
			steps += 1
		return q


	## floor(a / b) bit by bit, for a quotient below 2^54; a is left holding the remainder.
	static func _divide_bits(a: PackedInt64Array, b: PackedInt64Array) -> int:
		var q := 0
		for bit in range(53, -1, -1):
			var w := b.duplicate()
			_big_shl(w, bit)
			if _big_cmp(a, w) >= 0:
				_big_sub(a, w)
				q += 1 << bit
		return q


	## The top four limbs of a as a float (rounded to 53 bits).
	static func _top(a: PackedInt64Array) -> float:
		var f := 0.0
		for k in range(a.size() - 1, maxi(a.size() - 5, -1), -1):
			f = f * float(_LIMB) + float(a[k])
		return f


	# Unsigned big integers: little-endian limbs of 24 bits in a PackedInt64Array, at least one limb.

	static func _big_trim(a: PackedInt64Array) -> void:
		var n := a.size()
		while n > 1 and a[n - 1] == 0:
			n -= 1
		a.resize(n)


	static func _big_mul_small(a: PackedInt64Array, m: int) -> void:
		var carry := 0
		for k in a.size():
			var x: int = a[k] * m + carry
			a[k] = x & _LIMB_MASK
			carry = x >> _LIMB_BITS
		while carry > 0:
			a.append(carry & _LIMB_MASK)
			carry = carry >> _LIMB_BITS


	## a *= m, for 0 <= m < 2^54, in two halves of 27 bits.
	static func _big_mul_int(a: PackedInt64Array, m: int) -> void:
		var high := a.duplicate()
		_big_mul_small(high, m >> 27)
		_big_shl(high, 27)
		_big_mul_small(a, m & ((1 << 27) - 1))
		_big_add(a, high)
		_big_trim(a)


	## a += b.
	static func _big_add(a: PackedInt64Array, b: PackedInt64Array) -> void:
		if a.size() < b.size():
			var grow := a.size()
			a.resize(b.size())
			for k in range(grow, a.size()):
				a[k] = 0
		var carry := 0
		for k in a.size():
			var x: int = a[k] + carry + (b[k] if k < b.size() else 0)
			a[k] = x & _LIMB_MASK
			carry = x >> _LIMB_BITS
		if carry > 0:
			a.append(carry)


	static func _big_add_small(a: PackedInt64Array, m: int) -> void:
		var carry := m
		var k := 0
		while carry > 0:
			if k == a.size():
				a.append(0)
			var x: int = a[k] + carry
			a[k] = x & _LIMB_MASK
			carry = x >> _LIMB_BITS
			k += 1


	static func _big_from_digits(d: String) -> PackedInt64Array:
		var a := PackedInt64Array([0])
		var k := 0
		while k < d.length():
			var take := mini(6, d.length() - k)
			var chunk := d.substr(k, take).to_int()
			var scale := 1
			for _j in take:
				scale *= 10
			_big_mul_small(a, scale)
			_big_add_small(a, chunk)
			k += take
		_big_trim(a)
		return a


	static func _big_mul_pow10(a: PackedInt64Array, e: int) -> void:
		while e >= 6:
			_big_mul_small(a, 1000000)
			e -= 6
		var scale := 1
		for _j in e:
			scale *= 10
		if scale > 1:
			_big_mul_small(a, scale)


	static func _big_shl(a: PackedInt64Array, bits: int) -> void:
		if bits <= 0:
			return
		var limbs := bits / _LIMB_BITS
		var rest := bits % _LIMB_BITS
		if rest > 0:
			var carry := 0
			for k in a.size():
				var x: int = (a[k] << rest) | carry
				a[k] = x & _LIMB_MASK
				carry = x >> _LIMB_BITS
			if carry > 0:
				a.append(carry)
		if limbs > 0:
			var zeros := PackedInt64Array()
			zeros.resize(limbs)
			zeros.fill(0)
			zeros.append_array(a)
			a.resize(zeros.size())
			for k in zeros.size():
				a[k] = zeros[k]
		_big_trim(a)


	static func _big_bitlen(a: PackedInt64Array) -> int:
		var top: int = a[a.size() - 1]
		var bits := 0
		while top > 0:
			bits += 1
			top = top >> 1
		return (a.size() - 1) * _LIMB_BITS + bits


	static func _big_cmp(a: PackedInt64Array, b: PackedInt64Array) -> int:
		if a.size() != b.size():
			return 1 if a.size() > b.size() else -1
		for k in range(a.size() - 1, -1, -1):
			if a[k] != b[k]:
				return 1 if a[k] > b[k] else -1
		return 0


	## a -= b, for a >= b.
	static func _big_sub(a: PackedInt64Array, b: PackedInt64Array) -> void:
		var borrow := 0
		for k in a.size():
			var x: int = a[k] - borrow - (b[k] if k < b.size() else 0)
			if x < 0:
				x += _LIMB
				borrow = 1
			else:
				borrow = 0
			a[k] = x
		_big_trim(a)
