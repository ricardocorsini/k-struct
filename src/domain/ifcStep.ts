/** Bounded ISO 10303-21 value reader. Geometry interpretation lives in ifc.ts. */
export type StepRef = { ref: number };
export type StepTyped = { type: string; values: StepValue[] };
export type StepValue =
  | number
  | string
  | null
  | StepRef
  | StepTyped
  | StepValue[];
export type StepEntity = { id: number; type: string; values: StepValue[] };

export function readStep(source: string) {
  if (source.length > 20_000_000) throw Error("IFC excede o limite de 20 MB.");
  let pos = 0;
  function skip() {
    for (;;) {
      while (/\s/.test(source[pos] ?? "") && pos < source.length) pos++;
      if (source.slice(pos, pos + 2) !== "/*") break;
      const end = source.indexOf("*/", pos + 2);
      if (end < 0) throw Error("Comentário IFC não terminado.");
      pos = end + 2;
    }
  }
  function fail(): never {
    throw Error(`Sintaxe IFC inválida na posição ${pos}.`);
  }
  function token(pattern: RegExp) {
    const match = pattern.exec(source.slice(pos));
    if (!match) return fail();
    pos += match[0].length;
    return match[0];
  }
  function take(text: string) {
    skip();
    if (!source.startsWith(text, pos)) fail();
    pos += text.length;
  }
  function list(depth: number): StepValue[] {
    if (depth > 64) throw Error("IFC excede a profundidade máxima de 64.");
    take("(");
    skip();
    const values: StepValue[] = [];
    if (source[pos] !== ")")
      for (;;) {
        values.push(value(depth + 1));
        skip();
        if (source[pos] !== ",") break;
        pos++;
      }
    take(")");
    return values;
  }
  function value(depth: number): StepValue {
    skip();
    const char = source[pos];
    if (char === "(") return list(depth);
    if (char === "$" || char === "*") {
      pos++;
      return null;
    }
    if (char === "#") {
      pos++;
      return { ref: Number(token(/^\d+/)) };
    }
    if (char === "'") {
      pos++;
      let result = "";
      let closed = false;
      while (pos < source.length) {
        const c = source[pos++];
        if (c === "'") {
          if (source[pos] === "'") {
            result += "'";
            pos++;
          } else {
            closed = true;
            break;
          }
        } else result += c;
      }
      if (!closed) fail();
      result = result
        .replace(
          /\\X([24])\\([0-9A-Fa-f]+)\\X0\\/g,
          (_, n: string, hex: string) => {
            const width = Number(n) * 2;
            if (hex.length % width) throw Error("Escape Unicode IFC inválido.");
            let decoded = "";
            for (let i = 0; i < hex.length; i += width)
              decoded +=
                n === "2"
                  ? String.fromCharCode(parseInt(hex.slice(i, i + width), 16))
                  : String.fromCodePoint(parseInt(hex.slice(i, i + width), 16));
            return decoded;
          },
        )
        .replace(/\\\\/g, "\\");
      if (/\\(?:X|S|P)/.test(result))
        throw Error("Codificação STEP fora do subconjunto Unicode X2/X4.");
      return result;
    }
    if (char === "." && /^\.[A-Z_][A-Z0-9_]*\./i.test(source.slice(pos)))
      return token(/^\.[A-Z_][A-Z0-9_]*\./i).toUpperCase();
    if (/[+\-\d.]/.test(char ?? "")) {
      const n = Number(token(/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?/));
      if (!Number.isFinite(n)) throw Error("Número IFC não finito.");
      return n;
    }
    const type = token(/^[A-Z][A-Z0-9_]*/i).toUpperCase();
    return { type, values: list(depth) };
  }
  take("ISO-10303-21;");
  take("HEADER;");
  let schema = "";
  while (true) {
    skip();
    if (source.startsWith("ENDSEC;", pos)) {
      pos += 7;
      break;
    }
    const name = token(/^[A-Z_]+/i).toUpperCase();
    const values = list(0);
    take(";");
    if (name === "FILE_SCHEMA")
      schema = String((values[0] as StepValue[])?.[0]);
  }
  if (schema !== "IFC4X3_ADD2")
    throw Error("Use IFC 4.3 ADD2 (FILE_SCHEMA IFC4X3_ADD2).");
  take("DATA;");
  const entities = new Map<number, StepEntity>();
  for (;;) {
    skip();
    if (source.startsWith("ENDSEC;", pos)) {
      pos += 7;
      break;
    }
    take("#");
    const id = Number(token(/^\d+/));
    take("=");
    const type = token(/^[A-Z][A-Z0-9_]*/i).toUpperCase();
    if (!Number.isSafeInteger(id) || id < 1 || entities.has(id))
      throw Error(`ID STEP duplicado ou inválido: #${id}.`);
    entities.set(id, { id, type, values: list(0) });
    take(";");
    if (entities.size > 100_000) throw Error("IFC excede 100.000 entidades.");
  }
  take("END-ISO-10303-21;");
  skip();
  if (pos !== source.length) fail();
  function refs(v: StepValue) {
    if (Array.isArray(v)) v.forEach(refs);
    else if (v && typeof v === "object") {
      if ("ref" in v) {
        if (!entities.has(v.ref))
          throw Error(`Referência IFC inexistente: #${v.ref}.`);
      } else v.values.forEach(refs);
    }
  }
  for (const e of entities.values()) refs(e.values);
  return entities;
}

export function stepString(value: string) {
  const encoded = value
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "''")
    .replace(
      /[^\x20-\x7e]/g,
      (c) =>
        `\\X2\\${c.charCodeAt(0).toString(16).padStart(4, "0").toUpperCase()}\\X0\\`,
    );
  return `'${encoded}'`;
}
