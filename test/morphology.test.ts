import assert from "node:assert/strict";
import test from "node:test";
import { deriveContinuativeTransfers } from "../src/continuative-transfers.ts";
import { compileAlignmentPipeline } from "../src/dataset.ts";
import { deriveVerbReadings } from "../src/morphology.ts";
import type { PipelineSources } from "../src/dataset.ts";
import type { Aligner, Segment } from "../src/types.ts";
import { jmdict, jmdictSense, kanjidic } from "./support/dictionaries.ts";

function entry(
  id: string,
  spelling: string,
  reading: string,
  partOfSpeech: string,
  readingTags: string[] = [],
  spellingTags: string[] = [],
) {
  return {
    id,
    kanji: [{ text: spelling, tags: spellingTags }],
    kana: [{ text: reading, appliesToKanji: ["*"], tags: readingTags }],
    sense: [
      jmdictSense({
        partOfSpeech: [partOfSpeech],
        appliesToKanji: ["*"],
        appliesToKana: ["*"],
        languageSource: [],
        gloss: [],
      }),
    ],
  };
}

test("regular ichidan and godan classes produce continuatives and ず negatives", () => {
  const words = [
    entry("1000000", "植える", "うえる", "v1"),
    entry("1000001", "書く", "かく", "v5k"),
    entry("1000002", "泳ぐ", "およぐ", "v5g"),
    entry("1000003", "遊ぶ", "あそぶ", "v5b"),
    entry("1000004", "読む", "よむ", "v5m"),
    entry("1000005", "死ぬ", "しぬ", "v5n"),
    entry("1000006", "帰る", "かえる", "v5r"),
    entry("1000007", "話す", "はなす", "v5s"),
    entry("1000008", "待つ", "まつ", "v5t"),
    entry("1000009", "買う", "かう", "v5u"),
  ];
  const { continuatives, negatives, witnesses } = deriveVerbReadings(jmdict({ words }));
  for (const [character, stem, negative] of [
    ["植", "うえ", "うえず"],
    ["書", "かき", "かかず"],
    ["泳", "およぎ", "およがず"],
    ["遊", "あそび", "あそばず"],
    ["読", "よみ", "よまず"],
    ["死", "しに", "しなず"],
    ["帰", "かえり", "かえらず"],
    ["話", "はなし", "はなさず"],
    ["待", "まち", "またず"],
    ["買", "かい", "かわず"],
  ]) {
    assert.deepEqual(continuatives.get(character), [stem]);
    assert.deepEqual(negatives.get("不" + character), [negative]);
  }
  assert.deepEqual(
    witnesses.find((witness) => witness.spelling === "植える"),
    { id: "1000000", spelling: "植える", reading: "うえる", stem: "うえ" },
  );
});

test("irregular classes, adjectives, nouns, expressions, and suspect readings are excluded", () => {
  const words = [
    entry("1000000", "来る", "くる", "vk"),
    entry("1000001", "行く", "いく", "v5k-s"),
    entry("1000002", "有る", "ある", "v5r-i"),
    entry("1000003", "呉れる", "くれる", "v1-s"),
    entry("1000004", "問う", "とう", "v5u-s"),
    entry("1000005", "得る", "うる", "v5uru"),
    entry("1000006", "母", "ふくろ", "n"),
    entry("1000007", "俄か", "にわか", "adj-na"),
    entry("1000008", "書く", "かく", "v5k", ["ik"]),
    entry("1000009", "植える", "ウエル", "v1", ["sk"]),
  ];
  const expression = entry("1000010", "目がある", "めがある", "v5r");
  expression.sense[0].partOfSpeech.push("exp");
  words.push(expression);
  const verbs = deriveVerbReadings(jmdict({ words }));
  assert.equal(verbs.continuatives.size, 0);
  assert.equal(verbs.negatives.size, 0);
});

test("sense restrictions control the conjugation class of each exact pair", () => {
  const word = entry("1000000", "着る", "きる", "v1");
  word.kanji.push({ text: "切る", tags: [] });
  word.sense = [
    jmdictSense({ partOfSpeech: ["v1"], appliesToKanji: ["着る"], appliesToKana: ["きる"] }),
    jmdictSense({ partOfSpeech: ["v5r"], appliesToKanji: ["切る"], appliesToKana: ["きる"] }),
  ];
  const { continuatives, negatives } = deriveVerbReadings(jmdict({ words: [word] }));
  assert.deepEqual(continuatives.get("着"), ["き"]);
  assert.deepEqual(continuatives.get("切"), ["きり"]);
  assert.deepEqual(negatives.get("不着"), ["きず"]);
  assert.deepEqual(negatives.get("不切"), ["きらず"]);
  word.sense.push(
    jmdictSense({ partOfSpeech: ["v5r"], appliesToKanji: ["着る"], appliesToKana: ["きる"] }),
  );
  const ambiguous = deriveVerbReadings(jmdict({ words: [word] }));
  assert.equal(ambiguous.continuatives.has("着"), false);
  assert.equal(ambiguous.negatives.has("不着"), false);
});

test("multi-kanji and kana-prefixed forms cannot supply single-character readings", () => {
  const words = [
    entry("1000000", "取り扱う", "とりあつかう", "v5u"),
    entry("1000001", "引取る", "ひきとる", "v5r"),
    entry("1000002", "ひき取る", "ひきとる", "v5r"),
    entry("1000003", "𠮟る", "しかる", "v5r"),
  ];
  assert.deepEqual([...deriveVerbReadings(jmdict({ words })).continuatives], [["𠮟", ["しかり"]]]);
});

test("a compound's kana spelling is rejected when its reading also applies to a multi-kanji spelling", () => {
  const word = entry("1000000", "受けとる", "うけとる", "v5r");
  word.kanji.push({ text: "受け取る", tags: [] });
  const verbs = deriveVerbReadings(jmdict({ words: [word] }));
  assert.equal(verbs.continuatives.size, 0);
  assert.equal(verbs.negatives.size, 0);
});

test("attested verb components also identify a compound whose second verb is written only in kana", () => {
  const words = [
    entry("1000000", "押す", "おす", "v5s"),
    entry("1000001", "除ける", "のける", "v1"),
    entry("1000002", "押しのける", "おしのける", "v1"),
  ];
  const { continuatives, negatives, witnesses } = deriveVerbReadings(jmdict({ words }));
  assert.deepEqual(continuatives.get("押"), ["おし"]);
  assert.deepEqual(negatives.get("不押"), ["おさず"]);
  assert.equal(
    witnesses.some((witness) => witness.spelling === "押しのける"),
    false,
  );
});

test("written okurigana and verb endings must agree with the reading and class", () => {
  const words = [
    entry("1000000", "植える", "うわる", "v1"),
    entry("1000001", "書く", "かく", "v5r"),
    entry("1000002", "食べる", "べる", "v1"),
  ];
  const verbs = deriveVerbReadings(jmdict({ words }));
  assert.equal(verbs.continuatives.size, 0);
  assert.equal(verbs.negatives.size, 0);
});

test("normalized stems retain exact source witnesses and deduplicate equivalent spellings", () => {
  const words = [
    entry("1000000", "植エル", "ウエル", "v1"),
    entry("1000001", "植える", "うえる", "v1"),
  ];
  const { continuatives, witnesses } = deriveVerbReadings(jmdict({ words }));
  assert.deepEqual(continuatives.get("植"), ["うえ"]);
  assert.equal(witnesses.length, 2);
  assert.ok(
    witnesses.some((witness) => witness.spelling === "植エル" && witness.reading === "ウエル"),
  );
});

test("irregular and search-only verb spellings cannot supply negative predicates", () => {
  const words = [
    entry("1", "登る", "のぼる", "v5r", [], ["sK"]),
    entry("2", "昇る", "のぼる", "v5r", [], ["iK"]),
  ];
  assert.equal(deriveVerbReadings(jmdict({ words })).negatives.size, 0);
});

test("a search-only multi-kanji spelling does not disqualify a regular negative", () => {
  const word = entry("1", "分かる", "わかる", "v5r");
  word.kanji.push({ text: "理解る", tags: ["sK"] });
  const verbs = deriveVerbReadings(jmdict({ words: [word] }));
  assert.deepEqual(verbs.negatives.get("不分"), ["わからず"]);
  assert.equal(verbs.continuatives.has("分"), false);
});

test("the negative licenses the whole predicate alongside independently read characters", () => {
  const dictionary = jmdict({
    words: [
      entry("1", "踏む", "ふむ", "v5m"),
      entry("2", "土不踏", "つちふまず", "n"),
      entry("3", "土不踏", "つちぶまず", "n"),
      entry("4", "土", "つち", "n"),
    ],
  });
  const characters = kanjidic({ characters: [] });
  const withNegatives = compileAlignmentPipeline(dictionary, characters, {
    continuativeStems: false,
  });
  const alignment = withNegatives.align("土不踏", "つちふまず");
  assert.deepEqual(alignment.segments, [
    ["土", "つち"],
    ["不踏", "ふまず"],
  ]);
  assert.ok(alignment.evidence?.[1].rules.includes("negative-verb"));
  assert.deepEqual(withNegatives.align("土不踏", "つちぶまず").segments, [
    ["土不踏", "つちぶまず"],
  ]);
  const withoutNegatives = compileAlignmentPipeline(dictionary, characters, {
    negativeVerbs: false,
  });
  assert.deepEqual(withoutNegatives.align("土不踏", "つちふまず").segments, [
    ["土不踏", "つちふまず"],
  ]);
});

test("a reviewed continuative inside a longer noun can divide a verb and a prefixed copula", () => {
  const verb = entry("2", "御座す", "おます", "v-unspec", [], ["sK"]);
  verb.sense[0].partOfSpeech.push("aux-v");
  const dictionary = jmdict({
    words: [
      entry("1", "御座所", "おましどころ", "n"),
      verb,
      entry("3", "で御座す", "でおます", "cop", [], ["sK"]),
      entry("4", "御座す", "おわす", "vs-c"),
      entry("5", "御座", "おま", "n"),
    ],
  });
  const characters = kanjidic({ characters: [] });
  const sources: PipelineSources = {
    lexicalEvidence: [
      {
        spelling: "御座所",
        reading: "おましどころ",
        segments: [
          ["御", "お"],
          ["座", "まし"],
          ["所", "どころ"],
        ],
        reason: "The headword divides お‐まし.",
        sources: [{ url: "https://kotobank.jp/word/御座-452083" }],
      },
    ],
  };
  const pipeline = compileAlignmentPipeline(dictionary, characters, {}, sources);
  const result = pipeline.align("御座す", "おます");
  assert.deepEqual(result.segments, [["御", "お"], ["座", "ま"], "す"]);
  assert.deepEqual(result.evidence?.[1].rules, ["continuative-transfer"]);
  assert.deepEqual(pipeline.align("で御座す", "でおます").segments, ["で", ...result.segments]);
  assert.deepEqual(pipeline.align("御座す", "おわす").segments, [["御座", "おわ"], "す"]);
  assert.deepEqual(pipeline.align("御座", "おま").segments, [["御座", "おま"]]);
  assert.deepEqual(
    pipeline.continuativeTransfers.map(({ source }) => source.id),
    ["1", "1"],
  );
  const disabled = compileAlignmentPipeline(
    dictionary,
    characters,
    { continuativeTransfers: false },
    sources,
  );
  assert.deepEqual(disabled.align("御座す", "おます").segments, [["御座", "おま"], "す"]);
});

test("a transfer keeps the target's script and rejects competing boundaries", () => {
  const words = [entry("1", "甲乙", "あいうき", "n"), entry("2", "甲乙く", "アイウく", "v5k")];
  const align: Aligner = (spelling) => {
    if (spelling === "甲乙")
      return {
        status: "aligned",
        segments: [
          ["甲", "あ"],
          ["乙", "いうき"],
        ],
      };
    if (spelling === "甲乙丙")
      return {
        status: "aligned",
        segments: [
          ["甲", "あい"],
          ["乙", "うき"],
          ["丙", "え"],
        ],
      };
    return { status: "aligned", segments: [["甲乙", "アイウ"], "く"] };
  };
  const derive = () => deriveContinuativeTransfers(jmdict({ words }), align).wordAlignments;
  assert.deepEqual(derive().get("甲乙く")?.get("アイウく"), [["甲", "ア"], ["乙", "イウ"], "く"]);
  const ambiguous = deriveContinuativeTransfers(jmdict({ words }), (spelling, reading) => ({
    ...align(spelling, reading),
    status: spelling === "甲乙" ? "ambiguous" : "aligned",
  }));
  assert.equal(ambiguous.wordAlignments.size, 0);
  words.push(entry("3", "甲乙丙", "あいうきえ", "n"));
  assert.equal(derive().size, 0);
  words[2].kanji[0].tags.push("sK");
  assert.equal(derive().size, 1);
});

test("a continuative cannot leave a kanji silent, move a cut, or override a sense restriction", () => {
  const restricted = entry("6", "彩色く", "さいしく", "v4k");
  restricted.sense[0].appliesToKana = ["さいしょく"];
  const dictionary = jmdict({
    words: [
      entry("1", "料理", "りょうり", "n"),
      entry("2", "料理る", "りょうる", "v5r"),
      entry("3", "端折", "はしょり", "n"),
      entry("4", "端折る", "はしょる", "v5r"),
      entry("5", "彩色", "さいしき", "n"),
      restricted,
    ],
  });
  const segments: Record<string, Segment[]> = {
    料理: [
      ["料", "りょう"],
      ["理", "り"],
    ],
    料理る: [["料理", "りょう"], "る"],
    端折: [
      ["端", "はし"],
      ["折", "ょり"],
    ],
    端折る: [["端", "は"], ["折", "しょ"], "る"],
    彩色: [
      ["彩", "さい"],
      ["色", "しき"],
    ],
    彩色く: [["彩色", "さいし"], "く"],
  };
  const align: Aligner = (spelling) => ({ status: "aligned", segments: segments[spelling] });
  assert.equal(deriveContinuativeTransfers(dictionary, align).wordAlignments.size, 0);
  restricted.sense[0].appliesToKana = ["さいしく"];
  const { wordAlignments } = deriveContinuativeTransfers(dictionary, align);
  assert.deepEqual(wordAlignments.get("彩色く")?.get("さいしく"), [
    ["彩", "さい"],
    ["色", "し"],
    "く",
  ]);
});
