/**
 * 一键全洁 — rewrite every virginity block in the live save.
 *
 * DoL keeps virginity as a plain object on the PC and on every NPC record:
 *   "virginity": { "anal": true, "oral": false, "penile": false,
 *                  "vaginal": false, "handholding": false,
 *                  "temple": false, "kiss": false }
 * The button forces anal / oral / penile / vaginal / handholding / kiss to
 * true everywhere it finds that block; `temple` is left exactly as it is.
 *
 * Only the live SugarCube variables are touched (no save-file text rewrite),
 * so the change lands in the current playthrough the same way any vanilla
 * parameter change does.
 */
import { Logger } from '../utils/logger.js';
import { getV } from './snapshot.js';

const logger = new Logger('Virginity');

/** Keys the button forces to true. `temple` is deliberately absent. */
const FLIP_KEYS = ['anal', 'oral', 'penile', 'vaginal', 'handholding', 'kiss'] as const;

export interface VirginityResetResult {
  ok: boolean;
  /** Player-facing one-liner for the options tab. */
  message: string;
  /** How many virginity blocks were rewritten. */
  characters: number;
  /** How many individual flags were flipped from false to true. */
  flags: number;
}

/**
 * Set every virginity flag above to true on the PC and on every NPC record.
 * Idempotent: a second click flips nothing.
 */
export function resetAllVirginity(): VirginityResetResult {
  const V = getV();
  if (!V) {
    return { ok: false, message: '当前没有存档，一键全洁未执行。', characters: 0, flags: 0 };
  }

  const blocks: Record<string, any>[] = [];
  const seen = new Set<Record<string, any>>();
  const addBlock = (holder: any): void => {
    const block = holder?.virginity;
    if (!block || typeof block !== 'object' || Array.isArray(block) || seen.has(block)) return;
    seen.add(block);
    blocks.push(block);
  };

  try { addBlock(V.player); } catch { /* keep going */ }
  // Named NPC records live in $NPCName; combat partners are $NPCList copies.
  for (const listKey of ['NPCName', 'NPCList']) {
    const list = (V as any)[listKey];
    if (!Array.isArray(list)) continue;
    for (const npc of list) {
      try { addBlock(npc); } catch { /* skip malformed entry */ }
    }
  }

  let flags = 0;
  for (const block of blocks) {
    for (const key of FLIP_KEYS) {
      if (block[key] !== true) {
        block[key] = true;
        flags++;
      }
    }
  }

  const names = FLIP_KEYS.join(' / ');
  const message = blocks.length === 0
    ? '没有找到任何 virginity 区块，一键全洁未执行。'
    : `一键全洁完成：${blocks.length} 个角色的 ${names} 已全部设为 true，temple 保持原样（本次改动 ${flags} 项）。`;
  logger.info(`one-click virginity: ${blocks.length} blocks, ${flags} flags flipped`);
  return { ok: blocks.length > 0, message, characters: blocks.length, flags };
}
