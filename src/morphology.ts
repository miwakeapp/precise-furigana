import { isKana, normalizeKana, splitGraphemes } from "./kana.ts";
import { addReading, enumeratePairs } from "./sources.ts";
import type { JMdict, JMdictWord, Pair, ReadingMap } from "./types.ts";

/** A regular verb whose continuative form gives its kanji the reading `stem`. */
export interface ContinuativeWitness {
  id: string;
  spelling: string;
  reading: string;
  stem: string;
}

export interface VerbReadings {
  continuatives: ReadingMap;
  /** Exact readings of two-kanji predicates such as `不登`. */
  negatives: ReadingMap;
  witnesses: ContinuativeWitness[];
}

interface VerbCandidate extends ContinuativeWitness {
  hasCompoundSpelling: boolean;
  negative: string | undefined;
  character: string;
  normalizedSpelling: string;
  normalizedReading: string;
  spellingStem: string;
}

const hanGraphemePattern = /^\p{Unified_Ideograph}[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]*$/u;
// Ordinary continuatives: https://a2.marugotoweb.jp/ja/grammar/reference/002.html
// Special JMdict conjugation classes intentionally have no rule here.
const regularEndings = new Map<string, [ending: string, continuative: string, negative: string]>([
  ["v1", ["る", "", "ず"]],
  ["v5b", ["ぶ", "び", "ばず"]],
  ["v5g", ["ぐ", "ぎ", "がず"]],
  ["v5k", ["く", "き", "かず"]],
  ["v5m", ["む", "み", "まず"]],
  ["v5n", ["ぬ", "に", "なず"]],
  ["v5r", ["る", "り", "らず"]],
  ["v5s", ["す", "し", "さず"]],
  ["v5t", ["つ", "ち", "たず"]],
  ["v5u", ["う", "い", "わず"]],
]);

function allows(restrictions: string[], text: string): boolean {
  return restrictions.includes("*") || restrictions.includes(text);
}

function applicablePartsOfSpeech(word: JMdictWord, pair: Pair): Set<string> {
  const senses = word.sense.filter(
    (sense) =>
      allows(sense.appliesToKanji, pair.spelling) && allows(sense.appliesToKana, pair.reading),
  );
  return new Set(senses.flatMap((sense) => sense.partOfSpeech));
}

/** The kana folded into the last kanji when a verb's continuative is written without okurigana. */
export function compoundContinuativeEnding(word: JMdictWord, pair: Pair): string | undefined {
  const parts = applicablePartsOfSpeech(word, pair);
  const classes = [...parts].filter(isVerbClass);
  const ending = pair.spelling.at(-1);
  // Classical `おわす` and dialectal `おます` (also in the copula `でおます`) share
  // the す → し alternation. JMdict gives the latter verb no regular conjugation class.
  if (classes.length === 0 && (parts.has("aux-v") || parts.has("cop"))) {
    return ending === "す" ? "し" : undefined;
  }
  if (classes.length !== 1) return undefined;
  if (classes[0] === "vs-c" && ending === "す") return "し";
  // Yodan and godan verbs have the same continuative endings.
  const forms = regularEndings.get(classes[0].replace(/^v4/u, "v5"));
  if (!forms || forms[0] !== ending || !forms[1]) return undefined;
  return forms[1];
}

function isVerbClass(partOfSpeech: string): boolean {
  return /^v(?:[1-5]|[knrsz])/u.test(partOfSpeech);
}

function unreliableSpelling(tags: string[]): boolean {
  return tags.some((tag) => tag === "sK" || tag === "iK");
}

function countIdeographs(text: string): number {
  return splitGraphemes(text).filter((grapheme) => hanGraphemePattern.test(grapheme)).length;
}

function compareText(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

/** Derive omitted-okurigana continuatives and `不` predicates from regular one-kanji verbs. */
export function deriveVerbReadings(jmdict: JMdict): VerbReadings {
  const candidates: VerbCandidate[] = [];
  const verbReadings = new Set<string>();

  for (const word of jmdict.words) {
    const pairs = [...enumeratePairs({ words: [word] })];
    const compoundsByReading = Map.groupBy(
      pairs.filter((pair) => pair.kind === "kanji" && countIdeographs(pair.spelling) > 1),
      (pair) => pair.reading,
    );
    for (const pair of pairs) {
      if (pair.readingTags.some((tag) => tag === "ik" || tag === "sk") || !isKana(pair.reading))
        continue;
      const partsOfSpeech = applicablePartsOfSpeech(word, pair);
      const classes = [...partsOfSpeech].filter(isVerbClass);
      const normalizedReading = normalizeKana(pair.reading);
      if (classes.length > 0) verbReadings.add(normalizedReading);
      if (
        pair.kind !== "kanji" ||
        classes.length !== 1 ||
        !regularEndings.has(classes[0]) ||
        partsOfSpeech.has("exp")
      )
        continue;
      const compounds = compoundsByReading.get(pair.reading);
      if (compounds?.some((other) => !unreliableSpelling(other.spellingTags))) continue;

      const graphemes = splitGraphemes(pair.spelling);
      if (
        graphemes.length < 2 ||
        !hanGraphemePattern.test(graphemes[0]) ||
        !graphemes.slice(1).every(isKana)
      )
        continue;
      const okurigana = normalizeKana(graphemes.slice(1).join(""));
      if (!normalizedReading.endsWith(okurigana) || normalizedReading.length <= okurigana.length)
        continue;
      const [ending, continuative, negative] = regularEndings.get(classes[0])!;
      if (!okurigana.endsWith(ending) || !normalizedReading.endsWith(ending)) continue;
      const normalizedSpelling = graphemes[0] + okurigana;
      const base = normalizedReading.slice(0, -ending.length);
      const stem = base + continuative;
      const spellingStem = normalizedSpelling.slice(0, -ending.length) + continuative;
      if (!stem) continue;
      candidates.push({
        character: graphemes[0],
        hasCompoundSpelling: compounds !== undefined,
        normalizedSpelling,
        normalizedReading,
        spellingStem,
        id: pair.id,
        spelling: pair.spelling,
        reading: pair.reading,
        stem,
        negative: unreliableSpelling(pair.spellingTags) ? undefined : base + negative,
      });
    }
  }

  // A multi-kanji alternative, even a search spelling, disqualifies the single-kanji
  // continuative. The two-kanji negative can use an ordinary verb such as `分かる`
  // even when its entry also indexes a search spelling such as `理解る`.
  const byCharacter = Map.groupBy(
    candidates.filter((candidate) => !candidate.hasCompoundSpelling),
    (candidate) => candidate.character,
  );
  const continuatives: ReadingMap = new Map();
  const negatives: ReadingMap = new Map();
  const witnesses: ContinuativeWitness[] = [];
  const witnessed = new Set<string>();
  candidates.sort(
    (left, right) =>
      compareText(left.character, right.character) ||
      compareText(left.stem, right.stem) ||
      compareText(left.id, right.id) ||
      compareText(left.spelling, right.spelling),
  );
  for (const candidate of candidates) {
    const compound = byCharacter.get(candidate.character)?.some((base) => {
      if (
        !candidate.normalizedSpelling.startsWith(base.spellingStem) ||
        !candidate.normalizedReading.startsWith(base.stem)
      )
        return false;
      const spellingSuffix = candidate.normalizedSpelling.slice(base.spellingStem.length);
      const readingSuffix = candidate.normalizedReading.slice(base.stem.length);
      return (
        spellingSuffix !== "" && spellingSuffix === readingSuffix && verbReadings.has(readingSuffix)
      );
    });
    if (compound) continue;
    if (candidate.negative !== undefined)
      addReading(negatives, "不" + candidate.character, candidate.negative);
    if (candidate.hasCompoundSpelling) continue;
    addReading(continuatives, candidate.character, candidate.stem);
    const witness = {
      id: candidate.id,
      spelling: candidate.spelling,
      reading: candidate.reading,
      stem: candidate.stem,
    };
    const key = JSON.stringify(witness);
    if (!witnessed.has(key)) {
      witnessed.add(key);
      witnesses.push(witness);
    }
  }
  return { continuatives, negatives, witnesses };
}
