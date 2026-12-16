import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { loadDataset } from "../src/dataset.ts";
import { recordKey } from "../src/segments.ts";
import type { Database } from "../src/types.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    database: { type: "string", default: "dist/precise-furigana.json" },
    explain: { type: "boolean", default: false },
  },
});
if (positionals.length !== 2)
  throw new Error("Usage: npm run inspect -- spelling reading [--explain] [--database file.json]");
const [spelling, reading] = positionals;
if (values.explain) {
  const dataset = await loadDataset();
  const pairs = [...dataset.pairs()].filter(
    (pair) => pair.spelling === spelling && pair.reading === reading,
  );
  console.log(
    JSON.stringify(
      {
        spelling,
        reading,
        algorithm: dataset.align(spelling, reading),
        records: pairs.map((pair) => ({
          id: pair.id,
          ...dataset.alignPair(pair),
          continuativeSource: dataset.continuativeTransfers.find(
            ({ target }) =>
              target.id === pair.id && target.spelling === spelling && target.reading === reading,
          )?.source,
          annotation: dataset.annotations.get(recordKey(pair.id, spelling, reading)),
        })),
      },
      undefined,
      2,
    ),
  );
} else {
  const database: Database = JSON.parse(await readFile(values.database, "utf8"));
  const records = Object.entries(database.entries).flatMap(([id, rows]) =>
    rows
      .filter((row) => row.spelling === spelling && row.reading === reading)
      .map((row) => ({ id, ...row })),
  );
  console.log(JSON.stringify(records, undefined, 2));
  if (!records.length) process.exitCode = 1;
}
