// The sawn end of a board, the sign of a page in the index: pale for a page in work, dark for a
// finished page (accepted). It is a picture only: the row has the status as text.
import type { TOC } from '@ember/component/template-only'
import { htmlSafe } from '@ember/template'

/** The rings: the radius across. A ring is 0.92 times as high as it is wide. */
const RINGS = [8, 15, 22, 30, 39, 49].map(rx => ({ rx, ry: rx * 0.92 }))

/** Where the heart of the log is, from the left. Boards one after the other are not the same. */
const HEARTS = [14, 40, 26]
const heart = (index: number): number => HEARTS[index % HEARTS.length] ?? 26
const paint = (finished: boolean) =>
  htmlSafe(
    finished
      ? '--kb-board: var(--ly-board-dark); --kb-grain: var(--ly-board-dark-grain)'
      : '--kb-board: var(--ly-board-pale); --kb-grain: var(--ly-board-pale-grain)',
  )

const BoardEnd: TOC<{ Args: { finished: boolean; index: number } }> = <template>
  <svg
    class='kb-board-end'
    width='52'
    height='36'
    viewBox='0 0 52 36'
    aria-hidden='true'
    data-finished={{if @finished 'true' 'false'}}
    style={{paint @finished}}
  >
    <rect width='52' height='36' fill='var(--kb-board)' />
    {{#each RINGS as |ring|}}
      <ellipse cx={{heart @index}} cy='40' rx={{ring.rx}} ry={{ring.ry}} />
    {{/each}}
    <rect class='kb-board-edge' x='.75' y='.75' width='50.5' height='34.5' rx='2.5' />
  </svg>
</template>

export default BoardEnd
