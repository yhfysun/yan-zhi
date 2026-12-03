/**
 * 弹幕游戏 harness：dev-only 入口，绕开直播页授权墙，直接挂 DanmakuGame。
 * 用法：desktop 的 vite 起来后访问 /game-harness.html?mode=chibi|stars|debate|surname|mbti
 * 交互冒烟只做「能渲染 + 能收礼物/弹幕 + 能切玩法」，不看像素。
 */
import { createApp, h, nextTick, onMounted, ref } from 'vue'
import DanmakuGame from '@yan-zhi/ui/components/live/DanmakuGame.vue'

const mode = new URLSearchParams(location.search).get('mode') || 'chibi'
const KEYWORD: Record<string, string> = {
  chibi: '东风',
  stars: '点灯',
  debate: '甜',
  surname: '王',
  mbti: 'INFP',
}

const app = createApp({
  setup() {
    const sayLog = ref<string[]>([])
    const gameRef = ref<InstanceType<typeof DanmakuGame> | null>(null)
    const onSay = (text: string) => {
      sayLog.value = [...sayLog.value.slice(-9), text]
    }
    const act = (kind: 'a' | 'b' | 'random' | 'noise' | 'rally' | 'keyword' | 'reset') => {
      const game = gameRef.value
      if (!game) return
      if (kind === 'a') {
        game.comment('1', '左侧测试')
        game.gift('super', '左侧测试')
      } else if (kind === 'b') {
        game.comment('2', '右侧测试')
        game.gift('super', '右侧测试')
      } else if (kind === 'random') {
        game.gift('battery', '随机礼物测试')
      } else if (kind === 'noise') {
        game.comment('随便聊聊', '未选边路人')
      } else if (kind === 'rally') {
        game.comment('随便聊聊', '左侧测试')
      } else if (kind === 'keyword') {
        game.comment(KEYWORD[mode] || '东风', '关键词测试')
      } else {
        game.reset()
      }
    }
    onMounted(() => {
      void nextTick(() => gameRef.value?.setMode(mode))
    })
    return () =>
      h('div', { style: 'position:relative;width:360px;height:720px;' }, [
        h('div', { style: 'position:relative;width:360px;height:640px;' }, [
          h(DanmakuGame, { ref: gameRef, active: true, onSay: onSay }),
        ]),
        h(
          'div',
          {
            id: 'say-log',
            style:
              'position:fixed;left:8px;bottom:8px;max-width:340px;font:11px monospace;color:#9fe08f;z-index:9;white-space:pre-wrap;text-shadow:0 1px 2px #000;',
          },
          sayLog.value.join('\n'),
        ),
        h(
          'div',
          {
            id: 'harness-controls',
            style:
              'position:absolute;left:8px;right:8px;top:648px;display:flex;flex-wrap:wrap;gap:4px;z-index:20;',
          },
          [
            h('button', { id: 'act-a', onClick: () => act('a') }, '左方选边+礼物'),
            h('button', { id: 'act-b', onClick: () => act('b') }, '右方选边+礼物'),
            h('button', { id: 'act-random', onClick: () => act('random') }, '随机礼物'),
            h('button', { id: 'act-noise', onClick: () => act('noise') }, '无关弹幕'),
            h('button', { id: 'act-rally', onClick: () => act('rally') }, '左侧应援×3'),
            h('button', { id: 'act-keyword', onClick: () => act('keyword') }, `关键词 ${KEYWORD[mode] || '东风'}`),
            h('button', { id: 'act-reset', onClick: () => act('reset') }, '重开'),
          ],
        ),
      ])
  },
})
void mode
app.mount('#app')
