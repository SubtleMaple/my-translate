import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fitWindow, MINIMAL, modeSize, NORMAL, titleControlsVisible } from '../src/main/windowLayout'
import type { WindowBounds } from '../src/shared/types'

const primary = { x: 0, y: 40, width: 1536, height: 824 }
const left = { x: -1280, y: -200, width: 1280, height: 984 }
const displays = [primary, left]

test('首次启动默认居中，失联显示器回到主工作区，尺寸能保留就保留', () => {
  assert.deepEqual(fitWindow(displays, NORMAL, null), { x: 528, y: 110, width: 480, height: 684 })
  assert.deepEqual(fitWindow(displays, MINIMAL, null), { x: 608, y: 332, width: 320, height: 240 })
  const saved = Object.freeze({ x: -1170, y: -120, width: 620, height: 700 })
  assert.deepEqual(fitWindow(displays, NORMAL, saved), saved)
  assert.deepEqual(fitWindow([primary], NORMAL, saved), { x: 458, y: 102, width: 620, height: 700 })
  assert.equal(fitWindow([], NORMAL, saved), null)
  assert.equal(fitWindow([{ ...primary, height: 0 }], NORMAL, saved), null)
})

test('仅一像素相交、标题栏高于任务栏、窗口过大时校正整个矩形', () => {
  const size = NORMAL.preferred
  assert.deepEqual(fitWindow([primary], NORMAL, { x: -479, y: -643, ...size }), { x: 0, y: 40, ...size })
  assert.deepEqual(fitWindow([primary], NORMAL, { x: 1535, y: 863, ...size }), { x: 1056, y: 180, ...size })
  assert.deepEqual(fitWindow([primary], NORMAL, { x: 72, y: 8, ...size }), { x: 72, y: 40, ...size })
  assert.deepEqual(fitWindow([primary], NORMAL, { x: -200, y: 60, width: 60000, height: 2000 }), primary)
  assert.deepEqual(fitWindow(displays, NORMAL, { x: -1640, y: -621, width: 550, height: 560 }),
    { x: -1280, y: -200, width: 550, height: 560 })
})

test('完整覆盖的跨屏布局保持不变，不把显示器错位或任务栏形成的空洞误判为可见', () => {
  const wide = { x: -300, y: 100, width: 770, height: 500 }
  assert.deepEqual(fitWindow(displays, NORMAL, wide), wide)
  assert.deepEqual(fitWindow([primary, { ...left, x: -1320 }], NORMAL, wide), { ...wide, x: 0 })
  const tall = { x: 40, y: -210, width: 420, height: 500 }
  const top = { x: 0, y: -1000, width: 1536, height: 1000 }
  assert.deepEqual(fitWindow([primary, top], NORMAL, tall), { ...tall, y: 40 })
  assert.deepEqual(fitWindow([{ ...primary, y: 0 }, top], NORMAL, tall), tall)
})

test('退出极简按当前位置选屏，恢复之前的普通尺寸，重启缺少普通尺寸时采用默认值', () => {
  const previous = { width: 900, height: 598 }
  const compact = { x: -320, y: 180, ...modeSize(previous, true, null) }
  assert.deepEqual(compact, { x: -320, y: 180, width: 320, height: 240 })
  assert.deepEqual(fitWindow(displays, NORMAL, compact, modeSize(compact, false, previous)),
    { x: -900, y: 180, ...previous })
  assert.deepEqual(fitWindow(displays, NORMAL, compact, modeSize(compact, false, null)),
    { x: -480, y: 100, ...NORMAL.preferred })
  assert.deepEqual(modeSize(MINIMAL.minimum, false, MINIMAL.minimum), NORMAL.preferred)
  assert.deepEqual(modeSize(MINIMAL.minimum, false, { width: 339, height: 419 }), NORMAL.minimum)
  const enlarged = { width: 620, height: 580 }
  assert.deepEqual(modeSize(enlarged, false, previous), enlarged)
  assert.deepEqual(modeSize({ width: 1100, height: 200 }, false, previous), { width: 1100, height: 598 })
  assert.deepEqual(modeSize(MINIMAL.minimum, true, null), MINIMAL.minimum)
})

test('工作区小于普通窗口下限时优先可用的屏幕，极小桌面至少保留顶部右侧按钮', () => {
  const small = { x: -350, y: -80, width: 300, height: 360 }
  const fromSmall = { x: -320, y: -60, width: 260, height: 140 }
  assert.deepEqual(fitWindow([small, primary], MINIMAL, fromSmall), fromSmall)
  assert.deepEqual(fitWindow([small, primary], NORMAL, fromSmall), { x: 598, y: 242, ...NORMAL.minimum })
  const fitted = fitWindow([small], NORMAL, fromSmall)!
  assert.deepEqual(fitted, { x: -390, y: -80, ...NORMAL.minimum })
  assert.equal(titleControlsVisible(fitted, [small]), true)
  assert.equal(titleControlsVisible({ x: -8, y: 32, width: 1552, height: 840 }, [primary]), true)
  assert.equal(titleControlsVisible({ x: 0, y: -60, ...NORMAL.preferred }, [primary]), false)
  assert.equal(titleControlsVisible({ x: 1520, y: 100, ...NORMAL.preferred }, [primary]), false)
})

test('DIP 缩放、负坐标和拔屏后的各尺寸始终可见，重复找回不会累积误差', () => {
  for (const scale of [1, 1.25, 1.5, 1.75, 2, 2.25]) {
    const width = Math.floor(1920 / scale)
    const area = { x: -width, y: -72, width, height: Math.floor(1080 / scale) - 40 }
    for (const layout of [NORMAL, MINIMAL]) {
      for (const position of [-4000, -1441, -990, -480, -1, 0, 90, 5000]) {
        const saved: WindowBounds = { x: position, y: Math.trunc(position / 2), width: 960, height: 700 }
        const bounds = fitWindow([area], layout, saved)!
        assert.ok(bounds.x >= area.x && bounds.x + bounds.width <= area.x + area.width)
        assert.ok(bounds.y >= area.y && bounds.y + bounds.height <= area.y + area.height)
        assert.ok(bounds.width >= layout.minimum.width && bounds.height >= layout.minimum.height)
        assert.equal(titleControlsVisible(bounds, [area]), true)
        assert.deepEqual(fitWindow([area], layout, bounds), bounds)
      }
    }
  }
})
