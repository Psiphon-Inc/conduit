/*
 * Copyright (c) 2026, Psiphon Inc.
 * All rights reserved.
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <http://www.gnu.org/licenses/>.
 */
package expo.modules.psiphontunnelcore

/**
 * A strict JSON (RFC 8259) parser for small documents such as claim status
 * reports. Unlike `org.json`, it accepts only double-quoted strings and
 * names, the literals `true`, `false` and `null`, and RFC numbers; no
 * comments, single quotes, unquoted names, trailing commas, duplicate names
 * or trailing content. Nesting deeper than `maxDepth` objects/arrays is
 * rejected as it is read, so recursion is bounded by `maxDepth`. Pure
 * Kotlin, so it behaves the same on Android and in JVM unit tests.
 */
internal object StrictJson {
    sealed class Value {
        data class Obj(val fields: Map<String, Value>) : Value()
        data class Arr(val items: List<Value>) : Value()
        data class Str(val value: String) : Value()

        /** The number exactly as written (`1`, `-2.5e3`). */
        data class Num(val raw: String) : Value()
        data class Bool(val value: Boolean) : Value()
        object Null : Value()
    }

    class Failure(message: String, val tooDeep: Boolean = false) : Exception(message)

    /** Parses [text] as one JSON value, or throws [Failure]. */
    fun parse(text: String, maxDepth: Int): Value {
        val reader = Reader(text, maxDepth)
        reader.skipWhitespace()
        val value = reader.value(0)
        reader.skipWhitespace()
        if (!reader.atEnd()) throw Failure("trailing content at ${reader.position}")
        return value
    }

    private class Reader(private val text: String, private val maxDepth: Int) {
        var position = 0
            private set

        fun atEnd() = position >= text.length

        fun skipWhitespace() {
            while (!atEnd()) {
                when (text[position]) {
                    ' ', '\t', '\n', '\r' -> position++
                    else -> return
                }
            }
        }

        private fun fail(what: String): Nothing = throw Failure("$what at $position")

        private fun expect(char: Char) {
            if (atEnd() || text[position] != char) fail("expected '$char'")
            position++
        }

        fun value(depth: Int): Value {
            if (atEnd()) fail("unexpected end")
            return when (text[position]) {
                '{' -> obj(depth + 1)
                '[' -> arr(depth + 1)
                '"' -> Value.Str(string())
                't' -> literal("true", Value.Bool(true))
                'f' -> literal("false", Value.Bool(false))
                'n' -> literal("null", Value.Null)
                else -> number()
            }
        }

        private fun enter(depth: Int) {
            if (depth > maxDepth) throw Failure("nested deeper than $maxDepth", tooDeep = true)
        }

        private fun obj(depth: Int): Value {
            enter(depth)
            expect('{')
            val fields = LinkedHashMap<String, Value>()
            skipWhitespace()
            if (!atEnd() && text[position] == '}') {
                position++
                return Value.Obj(fields)
            }
            while (true) {
                skipWhitespace()
                if (atEnd() || text[position] != '"') fail("expected a name")
                val name = string()
                if (fields.containsKey(name)) fail("duplicate name")
                skipWhitespace()
                expect(':')
                skipWhitespace()
                fields[name] = value(depth)
                skipWhitespace()
                if (atEnd()) fail("unexpected end")
                when (text[position++]) {
                    ',' -> continue
                    '}' -> return Value.Obj(fields)
                    else -> {
                        position--
                        fail("expected ',' or '}'")
                    }
                }
            }
        }

        private fun arr(depth: Int): Value {
            enter(depth)
            expect('[')
            val items = ArrayList<Value>()
            skipWhitespace()
            if (!atEnd() && text[position] == ']') {
                position++
                return Value.Arr(items)
            }
            while (true) {
                skipWhitespace()
                items.add(value(depth))
                skipWhitespace()
                if (atEnd()) fail("unexpected end")
                when (text[position++]) {
                    ',' -> continue
                    ']' -> return Value.Arr(items)
                    else -> {
                        position--
                        fail("expected ',' or ']'")
                    }
                }
            }
        }

        private fun literal(word: String, value: Value): Value {
            if (!text.startsWith(word, position)) fail("invalid literal")
            position += word.length
            return value
        }

        private fun string(): String {
            expect('"')
            val out = StringBuilder()
            while (true) {
                if (atEnd()) fail("unterminated string")
                val char = text[position++]
                when {
                    char == '"' -> return out.toString()
                    char == '\\' -> {
                        if (atEnd()) fail("unterminated escape")
                        when (val escape = text[position++]) {
                            '"', '\\', '/' -> out.append(escape)
                            'b' -> out.append('\b')
                            'f' -> out.append('\u000C')
                            'n' -> out.append('\n')
                            'r' -> out.append('\r')
                            't' -> out.append('\t')
                            'u' -> {
                                if (position + 4 > text.length) fail("short unicode escape")
                                val hex = text.substring(position, position + 4)
                                if (!hex.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) {
                                    fail("invalid unicode escape")
                                }
                                out.append(hex.toInt(16).toChar())
                                position += 4
                            }
                            else -> fail("invalid escape")
                        }
                    }
                    char < ' ' -> fail("control character in string")
                    else -> out.append(char)
                }
            }
        }

        private fun number(): Value {
            val start = position
            if (!atEnd() && text[position] == '-') position++
            if (atEnd() || !text[position].isAsciiDigit()) fail("invalid value")
            if (text[position] == '0') {
                position++
            } else {
                while (!atEnd() && text[position].isAsciiDigit()) position++
            }
            if (!atEnd() && text[position] == '.') {
                position++
                if (atEnd() || !text[position].isAsciiDigit()) fail("invalid fraction")
                while (!atEnd() && text[position].isAsciiDigit()) position++
            }
            if (!atEnd() && (text[position] == 'e' || text[position] == 'E')) {
                position++
                if (!atEnd() && (text[position] == '+' || text[position] == '-')) position++
                if (atEnd() || !text[position].isAsciiDigit()) fail("invalid exponent")
                while (!atEnd() && text[position].isAsciiDigit()) position++
            }
            return Value.Num(text.substring(start, position))
        }

        private fun Char.isAsciiDigit() = this in '0'..'9'
    }
}
