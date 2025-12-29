'use strict'

/**
 * Copyright Brian White. All rights reserved.
 *
 * @see https://github.com/mscdex/streamsearch
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to
 * deal in the Software without restriction, including without limitation the
 * rights to use, copy, modify, merge, publish, distribute, sublicense, and/or
 * sell copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
 * FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
 * IN THE SOFTWARE.
 *
 * Based heavily on the Streaming Boyer-Moore-Horspool C++ implementation
 * by Hongli Lai at: https://github.com/FooBarWidget/boyer-moore-horspool
 */

class StreamSearch {
  constructor (needle, contentCallback, needleCallback) {
    if (!Buffer.isBuffer(needle)) {
      throw new TypeError('The needle has to be a Buffer.')
    }

    const needleLength = needle.byteLength

    if (needleLength === 0) {
      throw new Error('The needle cannot be an empty Buffer.')
    }

    if (needleLength > 256) {
      throw new Error('The needle cannot have a length bigger than 256.')
    }

    this._needle = needle
    this._callback = contentCallback
    this._needle_callback = needleCallback
    this._lookbehind = null
    this._lookbehind_size = 0
    this._occ = null
  }

  push (chunk) {
    if (!Buffer.isBuffer(chunk)) {
      chunk = Buffer.from(chunk, 'binary')
    }

    let begin = 0
    const len = chunk.byteLength
    const needle = this._needle
    const needleLastCharIndex = needle.byteLength - 1
    const end = len - needleLastCharIndex

    // Positive: points to a position in `chunk`
    //           pos == 3 points to chunk[3]
    // Negative: points to a position in the lookbehind buffer
    //           pos == -2 points to lookbehind[lookbehindSize - 2]
    let pos = -this._lookbehind_size

    if (this._lookbehind_size) {
      // Lookbehind buffer is not empty. Perform Boyer-Moore-Horspool
      // search with character lookup code that considers both the
      // lookbehind buffer and the current round's haystack chunk.

      // these properties are guaranteed to be set if lookbehindSize > 0
      const occ = this._occ
      const lookbehind = this._lookbehind

      const lastNeedleChar = needle[needleLastCharIndex]
      if (pos < end) {
        // we already know the lookbehind buffer is a valid needle prefix, so
        // until we advance pos, we only need to check if chunk contains the
        // rest of the needle.
        const ch = chunk[pos + needleLastCharIndex]
        if (
          ch === lastNeedleChar &&
          !chunk.compare(needle, -pos, needleLastCharIndex, 0, pos + needleLastCharIndex)
        ) {
          this._lookbehind_size = 0
          begin = pos += needleLastCharIndex + 1
          if (this._needle_callback()) {
            return pos
          }
        } else {
          pos += occ[ch]
        }
      }

      // Loop until
      //   there is a match.
      // or until
      //   we've moved past the position that requires the
      //   lookbehind buffer. In this case we switch to the
      //   optimized loop.
      // or until
      //   the character to look at lies outside the haystack.
      const stop = end < 0 ? end : 0
      while (pos < stop) {
        const ch = chunk[pos + needleLastCharIndex]
        if (
          ch === lastNeedleChar &&
          !lookbehind.compare(needle, 0, -pos, this._lookbehind_size + pos, this._lookbehind_size) &&
          !chunk.compare(needle, -pos, needleLastCharIndex, 0, pos + needleLastCharIndex)
        ) {
          this._callback(lookbehind, 0, this._lookbehind_size + pos, false)
          this._lookbehind_size = 0
          begin = pos += needleLastCharIndex + 1
          if (this._needle_callback()) {
            return pos
          }
          break
        }
        pos += occ[ch]
      }

      // Drop as much of the lookbehind buffer as we can
      const lbSize = this._lookbehind_size
      if (lbSize > 0) {
        const firstNeedleChar = needle[0]
        while (pos < 0) {
          const found = lookbehind.subarray(0, lbSize).indexOf(firstNeedleChar, lbSize + pos)
          if (found === -1) {
            pos = 0
            break
          }
          const lbStart = lbSize - found
          if (
            !lookbehind.compare(needle, 1, lbStart, found + 1, lbSize) &&
            !chunk.compare(needle, lbStart, lbStart + len)
          ) {
            // Remove prefix from lookbehind buffer that can no-longer be part of the needle
            if (found) {
              this._callback(lookbehind, 0, found, false)
              lookbehind.copy(lookbehind, 0, found, lbStart)
            }

            // Append all of the current chunk
            lookbehind.set(chunk, lbStart)
            this._lookbehind_size += len - found
            return len
          }
          pos = found + 1 - lbSize
        }

        this._callback(lookbehind, 0, lbSize, false)
        this._lookbehind_size = 0
      }
    }

    // Lookbehind buffer is now empty. Native Buffer.indexOf performs
    // efficient searching using various methods (including BMH)
    // https://github.com/nodejs/nbytes/blob/dac045c3a39f2a4ba87337d9642b6ffa66e99d4b/include/nbytes.h#L320
    // So use that to cover the bulk of the available data:
    while (pos < end) {
      const found = chunk.indexOf(needle, pos)
      if (found !== -1) {
        if (found > begin) {
          this._callback(chunk, begin, found, true)
        }
        begin = pos = found + needleLastCharIndex + 1
        if (this._needle_callback() || pos === len) {
          return pos
        }
      } else {
        pos = end
      }
    }

    // There was no match. If there's trailing haystack data that we cannot
    // match yet (because the trailing data is less than the needle size) then
    // store it in the lookbehind buffer for the next chunk.
    const firstNeedleChar = needle[0]
    while (pos < len) {
      const found = chunk.indexOf(firstNeedleChar, pos)
      if (found === -1) {
        this._callback(chunk, begin, len, true)
        return len
      }
      if (!chunk.compare(needle, 1, len - found, found + 1)) {
        if (!this._lookbehind) {
          // Allocate lookbehind buffer and BMH lookup table on demand
          this._lookbehind = Buffer.allocUnsafe(needleLastCharIndex)
          // Populate occurrence table with analysis of the needle, ignoring the last letter.
          this._occ = new Uint8Array(256).fill(needleLastCharIndex + 1)
          for (let i = 0; i < needleLastCharIndex; i++) {
            this._occ[needle[i]] = needleLastCharIndex - i
          }
        }
        chunk.copy(this._lookbehind, 0, found)
        this._lookbehind_size = len - found
        if (found > begin) {
          this._callback(chunk, begin, found, true)
        }
        return len
      }
      pos = found + 1
    }

    if (len > begin) {
      this._callback(chunk, begin, len, true)
    }
  }

  destroy () {
    const lbSize = this._lookbehind_size
    if (lbSize && this._lookbehind) {
      this._callback(this._lookbehind, 0, lbSize, false)
    }
    this._lookbehind_size = 0
  }
}

module.exports = StreamSearch
