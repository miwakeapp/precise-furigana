import { isIdeograph, isKana, normalizeKana, splitGraphemes } from "./kana.ts";
import { compoundContinuativeEnding } from "./morphology.ts";
import { segmentText } from "./segments.ts";
import { enumeratePairs } from "./sources.ts";
import type { Aligner, JMdict, Pair, PassResult, Segment, WordAlignments } from "./types.ts";

export interface ContinuativeTransfer {
  target: Pair;
  source: Pair;
}

interface Target {
  pair: Pair;
  segments: Segment[];
  characters: string[];
  reading: string[];
  suffix: string;
  proposals: Map<string, { source: Pair; parts: Segment[] }>;
}

// Only the final group before a literal verb ending can lose a continuative kana.
// Keep all boundaries outside that group, including any prefix such as で.
function groupedVerbs(jmdict: JMdict, align: Aligner): Target[] {
  const targets: Target[] = [];
  for (const word of jmdict.words) {
    for (const pair of enumeratePairs({ words: [word] })) {
      const ending = pair.spelling.at(-1)!;
      if (
        pair.kind !== "kanji" ||
        !isKana(ending) ||
        !pair.reading.endsWith(ending) ||
        pair.readingTags.some((tag) => tag === "ik" || tag === "sk")
      )
        continue;
      const suffix = compoundContinuativeEnding(word, pair);
      if (!suffix) continue;
      const { status, segments } = align(pair.spelling, pair.reading);
      if (status !== "aligned") continue;
      const group = segments.at(-2);
      if (segments.at(-1) !== ending || !Array.isArray(group)) continue;
      const characters = splitGraphemes(group[0]);
      if (characters.length < 2 || !characters.every(isIdeograph)) continue;
      targets.push({
        pair,
        segments,
        characters,
        reading: splitGraphemes(group[1]),
        suffix,
        proposals: new Map(),
      });
    }
  }
  return targets;
}

// A source must divide the entire sequence into single kanji. For example,
// 御[お] 座[まし] 所[どころ] supplies the boundary for 御[お] 座[ま]す.
function project(target: Target, source: Segment[], start: number): Segment[] | undefined {
  const parts: Segment[] = [];
  let offset = 0;
  for (const [index, character] of target.characters.entries()) {
    const segment = source[start + index];
    if (!Array.isArray(segment) || segment[0] !== character) return undefined;
    const sound = splitGraphemes(segment[1]);
    if (index === target.characters.length - 1) {
      // Removing り from 料[りょう] 理[り] would leave 理 silent in 料理る.
      if (sound.length < 2 || normalizeKana(sound.at(-1)!) !== target.suffix) return undefined;
      sound.pop();
    }
    const reading = target.reading.slice(offset, offset + sound.length).join("");
    if (normalizeKana(reading) !== normalizeKana(sound.join(""))) return undefined;
    parts.push([character, reading]);
    offset += sound.length;
  }
  return offset === target.reading.length ? parts : undefined;
}

/** Transfer a continuative's internal cuts once, using only independently aligned words. */
export function deriveContinuativeTransfers(
  jmdict: JMdict,
  align: Aligner,
): PassResult<ContinuativeTransfer> {
  const targets = groupedVerbs(jmdict, align);
  const wordAlignments: WordAlignments = new Map();
  const witnesses: ContinuativeTransfer[] = [];
  if (!targets.length) return { wordAlignments, witnesses };

  const byFirst = Map.groupBy(targets, (target) => target.characters[0]);
  // Only align source words that contain the start of a requested kanji sequence.
  const starts = new Set(targets.map(({ characters }) => characters[0] + characters[1]));
  for (const pair of enumeratePairs(jmdict)) {
    if (
      pair.kind !== "kanji" ||
      pair.spellingTags.some((tag) => tag === "sK" || tag === "iK") ||
      pair.readingTags.some((tag) => tag === "sk" || tag === "ik")
    )
      continue;
    const units = splitGraphemes(pair.spelling);
    if (!units.some((unit, i) => i > 0 && starts.has(units[i - 1] + unit))) continue;
    const source = align(pair.spelling, pair.reading);
    if (source.status !== "aligned") continue;
    for (const [start, segment] of source.segments.entries()) {
      for (const target of byFirst.get(segmentText(segment)) ?? []) {
        if (pair.id === target.pair.id) continue;
        const parts = project(target, source.segments, start);
        if (!parts) continue;
        const key = JSON.stringify(parts);
        const previous = target.proposals.get(key);
        if (!previous || pair.spelling.length < previous.source.spelling.length) {
          target.proposals.set(key, { source: pair, parts });
        }
      }
    }
  }
  for (const { pair, proposals, segments } of targets) {
    if (proposals.size !== 1) continue;
    const { parts, source } = proposals.values().next().value!;
    const readings = wordAlignments.get(pair.spelling) ?? new Map<string, Segment[]>();
    readings.set(pair.reading, segments.toSpliced(-2, 1, ...parts));
    wordAlignments.set(pair.spelling, readings);
    witnesses.push({ target: pair, source });
  }
  return { wordAlignments, witnesses };
}
