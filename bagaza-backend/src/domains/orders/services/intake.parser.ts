/**
 * Pure, deterministic WhatsApp order parser.
 *
 * No database, no network, no LLM. Given the raw message and the real catalog it
 * either identifies exactly one variant or explains what is missing. Price is
 * never parsed from the message.
 */

export type CatalogVariant = {
  id: number;
  color: string;
  size: string;
  stock_qty: number;
  reserved_qty: number;
};

export type CatalogProduct = {
  id: number;
  code: string;
  name: string;
  availability_mode: string;
  variants: CatalogVariant[];
};

export type ParsedIntake =
  | { matched: false; reason: string }
  | {
      matched: true;
      productId: number;
      variantId: number;
      quantity: number;
      code: string;
      productName: string;
      color: string;
      size: string;
      missing: string[];
    };

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** Folds Arabic orthography and digits so "أسود" matches "اسود" and "٣" matches "3". */
export function normalizeText(input: string): string {
  return String(input)
    .replace(/[\u064B-\u065F\u0670]/g, '') // tashkeel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[٠-٩]/g, (digit) => String(ARABIC_DIGITS.indexOf(digit)))
    .replace(/[ـ]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/**
 * @param text    raw WhatsApp message
 * @param catalog active products that have a code
 */
export function parseOrderMessage(text: string, catalog: CatalogProduct[]): ParsedIntake {
  const normalized = normalizeText(text);
  if (!normalized) return { matched: false, reason: 'empty message' };

  // 1) product code — longest code wins, earliest occurrence breaks ties
  const codeMatches = catalog
    .map((product) => {
      const code = normalizeText(product.code);
      const index = normalized.indexOf(code);
      return { product, code, index };
    })
    .filter((row) => row.index >= 0 && row.code.length >= 3)
    .sort((a, b) => b.code.length - a.code.length || a.index - b.index);

  if (!codeMatches.length) {
    return { matched: false, reason: 'no product code found in the message' };
  }

  const { product } = codeMatches[0];

  // 2) colour — an explicit mention wins, otherwise infer only when unambiguous
  const colorGroups = groupByValue(product.variants.map((variant) => variant.color));
  const color = pickValue(normalized, [...colorGroups.keys()]);

  const missing: string[] = [];
  if (!color && colorGroups.size > 1) missing.push('اللون');

  // 3) size — narrowed by the chosen colour first
  let candidates = product.variants.filter(
    (variant) => !color || normalizeText(variant.color) === color,
  );
  const sizeKeys = [
    ...new Set(candidates.map((variant) => normalizeText(variant.size)).filter(Boolean)),
  ];
  let size = pickValue(normalized, sizeKeys);

  if (!size) {
    if (sizeKeys.length === 1) size = sizeKeys[0];
    else if (sizeKeys.length > 1) missing.push('المقاس');
  }
  if (size) {
    candidates = candidates.filter((variant) => normalizeText(variant.size) === size);
  }

  if (!candidates.length) {
    return {
      matched: false,
      reason: `no variant matches ${color ?? '?'} / ${size ?? '?'} for ${product.code}`,
    };
  }

  const resolvedColor =
    color ?? singleValue(candidates.map((variant) => variant.color)) ?? candidates[0].color;
  const resolvedSize =
    size ?? singleValue(candidates.map((variant) => variant.size)) ?? candidates[0].size;

  // 4) quantity — digits outside the product code, default 1
  const withoutCode = normalized.replace(normalizeText(product.code), ' ');
  const quantity = parseQuantity(withoutCode);

  return {
    matched: true,
    productId: product.id,
    variantId: candidates[0].id,
    quantity,
    code: product.code,
    productName: product.name,
    color: resolvedColor,
    size: resolvedSize,
    missing,
  };
}

function groupByValue(values: string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const value of values) {
    const key = normalizeText(value);
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return map;
}

/** Returns the longest catalog value present in the text. */
function pickValue(normalizedText: string, values: string[]): string | null {
  const matches = values
    .filter((value) => value && normalizedText.includes(value))
    .sort((a, b) => b.length - a.length);
  return matches[0] ?? null;
}

function singleValue(values: string[]): string | null {
  const distinct = new Set(values.map((value) => normalizeText(value)));
  return distinct.size === 1 ? values[0] : null;
}

function parseQuantity(text: string): number {
  const explicit = text.match(/(?:عدد|x|×)\s*(\d{1,2})\b/);
  if (explicit) return clampQuantity(Number(explicit[1]));

  const bare = text.match(/\b(\d{1,2})\b/g);
  if (!bare) return 1;
  const numbers = bare.map(Number).filter((value) => value >= 1 && value <= 99);
  if (!numbers.length) return 1;
  return clampQuantity(numbers[0]);
}

function clampQuantity(value: number): number {
  if (!Number.isFinite(value) || value < 1) return 1;
  return Math.min(Math.trunc(value), 20);
}

/** Questions in the customer's own language, built from the real catalog. */
export function buildClarificationQuestions(
  parsed: Extract<ParsedIntake, { matched: true }>,
  catalog: CatalogProduct[],
): string[] {
  const product = catalog.find((row) => row.id === parsed.productId);
  if (!product) return ['معلش، المنتج مش متاح دلوقتي'];

  const colors = [...new Set(product.variants.map((variant) => variant.color))];
  const sizes = [...new Set(product.variants.map((variant) => variant.size).filter(Boolean))];

  return parsed.missing.map((field) => {
    if (field === 'اللون') return `اللون المتاح: ${colors.join(' / ')} — تحب أنهي لون؟`;
    if (field === 'المقاس') return `المقاسات المتاحة: ${sizes.join(' / ')} — تحب أنهي مقاس؟`;
    return `محتاج أعرف ${field} من فضلك`;
  });
}
