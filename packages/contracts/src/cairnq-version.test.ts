/**
 * cairnq 的版本钉在三处：API 和 contracts 的 package.json（Node 侧的提交端与任务定义）、
 * `server/pyproject.toml`（Python worker 的消费端）。两侧共用同一个任务库，库的格式与
 * 任务的序列化跟着 cairnq 版本走 —— 只升一边，提交出去的任务就可能没人认得。
 * 三处都写**精确**版本，所以这里要求字面相同。
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

function npmPin(pkgJson: string): string | undefined {
  const pkg = JSON.parse(readFileSync(path.join(REPO_ROOT, pkgJson), 'utf8')) as { dependencies?: Record<string, string> }
  return pkg.dependencies?.cairnq
}

function pythonPin(): string | undefined {
  const toml = readFileSync(path.join(REPO_ROOT, 'server/pyproject.toml'), 'utf8')
  return /"cairnq==([^"]+)"/.exec(toml)?.[1]
}

describe('cairnq 版本', () => {
  it('api / contracts / worker 钉的是同一个精确版本', () => {
    const pins = {
      'apps/api/package.json': npmPin('apps/api/package.json'),
      'packages/contracts/package.json': npmPin('packages/contracts/package.json'),
      'server/pyproject.toml': pythonPin(),
    }
    const python = pins['server/pyproject.toml']
    expect(python, 'server/pyproject.toml 里找不到 "cairnq==<版本>"').toMatch(/^\d+\.\d+\.\d+/)
    expect(pins).toEqual({
      'apps/api/package.json': python,
      'packages/contracts/package.json': python,
      'server/pyproject.toml': python,
    })
  })
})
