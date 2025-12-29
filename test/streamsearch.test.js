'use strict'

const { test } = require('node:test')
const StreamSearch = require('../deps/streamsearch/sbmh')

test('streamSearch', async t => {
  t.plan(18)

  await t.test('should throw an error if the needle is not a Buffer', t => {
    t.plan(1)

    t.assert.throws(() => new StreamSearch(2), { message: 'The needle has to be a Buffer.' })
  })
  await t.test('should throw an error if the needle is an empty Buffer', t => {
    t.plan(1)

    t.assert.throws(() => new StreamSearch(Buffer.from('')), { message: 'The needle cannot be an empty Buffer.' })
  })
  await t.test('should throw an error if the needle is bigger than 256 bytes', t => {
    t.plan(1)

    t.assert.throws(() => new StreamSearch(Buffer.from(Array(257).fill('a').join(''))), { message: 'The needle cannot have a length bigger than 256.' })
  })

  await t.test('should process a Buffer without a needle', t => {
    t.plan(1)
    const needle = Buffer.from('\r\n')
    const observed = runStreamSearch(needle, [
      Buffer.from('bar hello')
    ])
    t.assert.deepStrictEqual(observed, [
      Buffer.from('bar hello')
    ])
  })

  await t.test('should cast a string without a needle', t => {
    t.plan(1)
    const needle = Buffer.from('\r\n')
    const observed = runStreamSearch(needle, [
      'bar hello'
    ])
    t.assert.deepStrictEqual(observed, [
      Buffer.from('bar hello')
    ])
  })

  await t.test('should process a chunk with a needle at the beginning', t => {
    t.plan(1)
    const needle = Buffer.from('\r\n')
    const observed = runStreamSearch(needle, [
      Buffer.from('\r\nbar hello')
    ])
    t.assert.deepStrictEqual(observed, [
      null,
      Buffer.from('bar hello')
    ])
  })

  await t.test('should process a chunk with a needle in the middle', t => {
    t.plan(1)
    const needle = Buffer.from('\r\n')
    const observed = runStreamSearch(needle, [
      Buffer.from('bar\r\n hello')
    ])
    t.assert.deepStrictEqual(observed, [
      Buffer.from('bar'),
      null,
      Buffer.from(' hello')
    ])
  })

  await t.test('should process a chunk with a needle at the end', t => {
    t.plan(1)
    const needle = Buffer.from('\r\n')
    const observed = runStreamSearch(needle, [
      Buffer.from('bar hello\r\n')
    ])
    t.assert.deepStrictEqual(observed, [
      Buffer.from('bar hello'),
      null
    ])
  })

  await t.test('should process a chunk with multiple needle at the end', t => {
    t.plan(1)
    const needle = Buffer.from('\r\n')
    const observed = runStreamSearch(needle, [
      Buffer.from('bar hello\r\n\r\n')
    ])
    t.assert.deepStrictEqual(observed, [
      Buffer.from('bar hello'),
      null,
      null
    ])
  })

  await t.test('should process two chunks without a needle', t => {
    t.plan(1)
    const needle = Buffer.from('\r\n')
    const observed = runStreamSearch(needle, [
      Buffer.from('bar'),
      Buffer.from('hello')
    ])
    t.assert.deepStrictEqual(observed, [
      Buffer.from('bar'),
      Buffer.from('hello')
    ])
  })

  await t.test('should process two chunks with an overflowing needle', t => {
    t.plan(1)
    const needle = Buffer.from('\r\n')
    const observed = runStreamSearch(needle, [
      Buffer.from('bar\r'),
      Buffer.from('\nhello')
    ])
    t.assert.deepStrictEqual(observed, [
      Buffer.from('bar'),
      null,
      Buffer.from('hello')
    ])
  })

  await t.test('should process two chunks with an overflowing needle /2', t => {
    t.plan(1)
    const needle = Buffer.from('test')
    const observed = runStreamSearch(needle, [
      Buffer.from('t'),
      Buffer.from('eshello')
    ])
    t.assert.deepStrictEqual(observed, [
      Buffer.from('t'),
      Buffer.from('eshello')
    ])
  })

  await t.test('should process two chunks with a potentially overflowing needle', t => {
    t.plan(1)
    const needle = Buffer.from('\r\n\n')
    const observed = runStreamSearch(needle, [
      Buffer.from('bar\r'),
      Buffer.from('\n\r\nhello')
    ])
    t.assert.deepStrictEqual(observed, [
      Buffer.from('bar'),
      Buffer.from('\r'),
      Buffer.from('\n\r\nhello')
    ])
  })

  await t.test('should process three chunks with a overflowing needle', t => {
    t.plan(1)
    const needle = Buffer.from('\r\n\n')
    const observed = runStreamSearch(needle, [
      Buffer.from('bar\r'),
      Buffer.from('\n'),
      Buffer.from('\nhello')
    ])
    t.assert.deepStrictEqual(observed, [
      Buffer.from('bar'),
      null,
      Buffer.from('hello')
    ])
  })

  await t.test('should process four chunks with a overflowing needle', t => {
    t.plan(1)
    const needle = Buffer.from('\r\n\n')
    const observed = runStreamSearch(needle, [
      Buffer.from('bar\r'),
      Buffer.from('\n'),
      Buffer.from('\n'),
      Buffer.from('hello')
    ])
    t.assert.deepStrictEqual(observed, [
      Buffer.from('bar'),
      null,
      Buffer.from('hello')
    ])
  })

  await t.test('should process four chunks with repeted starting overflowing needle', t => {
    t.plan(1)
    const needle = Buffer.from('\n\n\r')
    const observed = runStreamSearch(needle, [
      Buffer.from('\n'),
      Buffer.from('\n'),
      Buffer.from('\n'),
      Buffer.from('\r\nhello')
    ])
    t.assert.deepStrictEqual(observed, [
      Buffer.from('\n'),
      null,
      Buffer.from('\nhello')
    ])
  })

  await t.test('should process four chunks with a potentially overflowing needle', t => {
    t.plan(1)
    const needle = Buffer.from('\r\n\n')
    const observed = runStreamSearch(needle, [
      Buffer.from('bar\r'),
      Buffer.from('\n'),
      Buffer.from('\r'),
      Buffer.from('hello')
    ])
    t.assert.deepStrictEqual(observed, [
      Buffer.from('bar'),
      Buffer.from('\r\n'),
      Buffer.from('\r'),
      Buffer.from('hello')
    ])
  })

  await t.test('emits the current lookbehind buffer and resets when .destroy() is called', t => {
    t.plan(6)
    const observed = []
    const onData = (data, start, end, isSafeData) => {
      observed.push(isSafeData ? data.subarray(start, end) : Buffer.copyBytesFrom(data, start, end - start))
    }
    const onBoundary = () => {
      observed.push(null)
    }
    const s = new StreamSearch(Buffer.from('test'), onData, onBoundary)

    s.push('tes')
    t.assert.deepStrictEqual(observed, [])
    t.assert.deepStrictEqual(s._lookbehind_size, 3)

    s.destroy()
    t.assert.deepStrictEqual(observed, [
      Buffer.from('tes')
    ])
    t.assert.deepStrictEqual(s._lookbehind_size, 0)

    s.destroy() // repeated calls do nothing
    t.assert.deepStrictEqual(observed, [
      Buffer.from('tes')
    ])
    t.assert.deepStrictEqual(s._lookbehind_size, 0)
  })
})

function runStreamSearch (needle, chunks) {
  const observed = []
  const onData = (data, start, end, isSafeData) => {
    observed.push(isSafeData ? data.subarray(start, end) : Buffer.copyBytesFrom(data, start, end - start))
  }
  const onBoundary = () => {
    observed.push(null)
  }
  const s = new StreamSearch(needle, onData, onBoundary)
  for (const chunk of chunks) {
    s.push(chunk)
  }
  s.destroy()
  return observed
}
