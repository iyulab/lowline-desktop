import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, settingsFrom, settingsText } from '../settings.ts'

describe('settings', () => {
  it('are the defaults before any was written, and when what was written cannot be read', () => {
    expect(settingsFrom(null)).toEqual(DEFAULT_SETTINGS)
    expect(settingsFrom('{ not json')).toEqual(DEFAULT_SETTINGS)
    expect(settingsFrom('{"checkForUpdates":"no"}')).toEqual(DEFAULT_SETTINGS)
  })

  it('keep what was written', () => {
    expect(settingsFrom('{"checkForUpdates":false}')).toEqual({ ...DEFAULT_SETTINGS, checkForUpdates: false })
    expect(settingsFrom('{"outboundToldOnce":true}')).toEqual({ ...DEFAULT_SETTINGS, outboundToldOnce: true })
  })

  it('look for updates unless told not to, tell once what leaves the computer, and have no model until one is set up', () => {
    expect(DEFAULT_SETTINGS).toEqual({ checkForUpdates: true, outboundToldOnce: false, sendCountsFrom: null, model: null })
  })

  it('send counts only from the day a person said yes: anything else written there is no', () => {
    expect(settingsFrom('{"sendCountsFrom":"2026-12-04"}').sendCountsFrom).toBe('2026-12-04')
    for (const written of ['true', '"yes"', '""', '1', 'null']) expect(settingsFrom(`{"sendCountsFrom":${written}}`).sendCountsFrom).toBeNull()
  })

  it('keep the model set up, its address only when one was given', () => {
    expect(settingsFrom('{"model":{"preset":"ollama","baseUrl":null,"model":"qwen3:4b"}}').model).toEqual({
      preset: 'ollama',
      baseUrl: null,
      model: 'qwen3:4b',
    })
    expect(settingsFrom('{"model":{"preset":"custom","baseUrl":" http://127.0.0.1:1234/v1 ","model":"m"}}').model).toEqual({
      preset: 'custom',
      baseUrl: 'http://127.0.0.1:1234/v1',
      model: 'm',
    })
  })

  it('read a model on this computer under the name it has now, and leave a model of the same name elsewhere alone', () => {
    const read = (preset: string, model: string) => settingsFrom(JSON.stringify({ model: { preset, baseUrl: null, model } })).model?.model
    expect(read('local', 'gguf:qwen3-default')).toBe('gguf:basic')
    expect(read('local', 'gguf:qwen3-balanced')).toBe('gguf:balanced')
    expect(read('local', 'gguf:balanced')).toBe('gguf:balanced')
    expect(read('custom', 'gguf:qwen3-default')).toBe('gguf:qwen3-default')
    const old = '{"model":{"preset":"local","baseUrl":null,"model":"gguf:qwen3-default"}}'
    expect(JSON.parse(settingsText(settingsFrom(old), old)).model.model).toBe('gguf:basic')
  })

  it('have no model when what was written of it cannot be used, and keep the rest', () => {
    for (const model of ['"ollama"', '{"preset":"ollama"}', '{"model":"m"}', '{"preset":" ","model":"m"}', '{"preset":1,"model":"m"}']) {
      const read = settingsFrom(`{"checkForUpdates":false,"model":${model}}`)
      expect(read.model).toBeNull()
      expect(read.checkForUpdates).toBe(false)
    }
  })

  it('write the model back as read, so a setting changed elsewhere does not drop it', () => {
    const read = settingsFrom('{"model":{"preset":"anthropic","baseUrl":null,"model":"claude"}}')
    expect(settingsFrom(JSON.stringify({ ...read, checkForUpdates: false })).model).toEqual(read.model)
  })

  it('keeps a setting this release does not know when it writes, for the release that wrote it', () => {
    const newer = JSON.stringify({ checkForUpdates: true, outboundToldOnce: true, model: null, theme: 'dark' })
    const written = JSON.parse(settingsText({ ...DEFAULT_SETTINGS, checkForUpdates: false }, newer))
    expect(written).toEqual({ checkForUpdates: false, outboundToldOnce: false, sendCountsFrom: null, model: null, theme: 'dark' })
    // Nothing to keep from a missing or unreadable file.
    expect(JSON.parse(settingsText(DEFAULT_SETTINGS, null))).toEqual(DEFAULT_SETTINGS)
    expect(JSON.parse(settingsText(DEFAULT_SETTINGS, '{not json'))).toEqual(DEFAULT_SETTINGS)
    expect(JSON.parse(settingsText(DEFAULT_SETTINGS, '[1]'))).toEqual(DEFAULT_SETTINGS)
  })
})
