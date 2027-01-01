import * as fontkit from '@pdf-lib/fontkit';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  beginText,
  endText,
  PDFDocument,
  PDFFont,
  PDFHexString,
  PDFPage,
  setFontAndSize,
  setTextMatrix,
  showText,
  StandardFonts,
} from 'pdf-lib';

/**
 * Writes text in Latin and Indian letters. The standard PDF fonts only know Western
 * letters, and Indian scripts need their signs joined and moved, so this chooses a font
 * for every piece of text and places each sign itself.
 */

interface ShapedText {
  glyphs: unknown[];
  positions: Array<{ xAdvance: number; xOffset: number; yOffset: number }>;
}
interface ShapingFont {
  unitsPerEm: number;
  hasGlyphForCodePoint(codePoint: number): boolean;
  layout(text: string): ShapedText;
}

// @pdf-lib/fontkit 1.1.1 was compiled for this helper but does not bring it along.
// It is used in one place, a loop that yields values.
(globalThis as Record<string, unknown>).regeneratorRuntime ??= {
  mark: (fn: unknown) => fn,
  *wrap(step: (context: object) => unknown) {
    const context = {
      prev: 0,
      next: 0,
      isDone: false,
      stop() {
        this.isDone = true;
      },
    };
    for (;;) {
      const value = step(context);
      if (context.isDone) return;
      yield value;
    }
  },
};

const FONT_FILES = [
  'Roboto-Regular.ttf',
  'NotoSansDevanagari-VF.ttf',
  'NotoSansBengali-VF.ttf',
  'NotoSansGujarati-Regular.ttf',
  'NotoSansGurmukhi-VF.ttf',
  'NotoSansKannada-VF.ttf',
  'NotoSansMalayalam-VF.ttf',
  'NotoSansOriya-Regular.ttf',
  'NotoSansTamil-VF.ttf',
  'NotoSansTelugu-VF.ttf',
  'NotoNaskhArabic-Regular.ttf',
];

interface Positioner {
  applyAnchor(mark: { markAnchor: unknown }, base: unknown, index: number): void;
}

function openFont(bytes: Uint8Array): ShapingFont {
  const font = fontkit.create(bytes) as unknown as ShapingFont & {
    _layoutEngine: { engine: { GPOSProcessor: Positioner | null } };
  };
  const positioner = font._layoutEngine.engine.GPOSProcessor;
  if (positioner) {
    // Some fonts say with an empty anchor that a sign stays where it is. This version of
    // fontkit fails on it.
    const applyAnchor = positioner.applyAnchor.bind(positioner);
    positioner.applyAnchor = (mark, base, index) => {
      if (mark.markAnchor && base) applyAnchor(mark, base, index);
    };
  }
  return font;
}

/** Read once; they are the same for every payslip. */
const fonts = new Map<string, { bytes: Uint8Array; font: ShapingFont }>();
function fontFile(name: string) {
  let entry = fonts.get(name);
  if (!entry) {
    const bytes = readFileSync(join(__dirname, 'fonts', name));
    entry = { bytes, font: openFont(bytes) };
    fonts.set(name, entry);
  }
  return entry;
}

/** Signs that belong to the letter before them and must stay in its font. */
const JOINS_PREVIOUS = /[\p{M}\u200C\u200D]/u;

export class TextWriter {
  /** True after a letter was left out because no font has it. */
  hasMissingLetters = false;
  private readonly embedded = new Map<string, PDFFont>();

  private constructor(
    private readonly doc: PDFDocument,
    private readonly regular: PDFFont,
    private readonly bold: PDFFont,
    private readonly westernLetters: Set<number>,
  ) {}

  static async create(doc: PDFDocument): Promise<TextWriter> {
    doc.registerFontkit({ create: openFont } as unknown as Parameters<
      PDFDocument['registerFontkit']
    >[0]);
    const regular = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    return new TextWriter(doc, regular, bold, new Set(regular.getCharacterSet()));
  }

  widthOf(text: string, size: number, isBold = false): number {
    return this.split(text).reduce((width, part) => {
      if (!part.font) {
        return width + (isBold ? this.bold : this.regular).widthOfTextAtSize(part.text, size);
      }
      const { font } = fontFile(part.font);
      const units = font.layout(part.text).positions.reduce((sum, p) => sum + p.xAdvance, 0);
      return width + (units * size) / font.unitsPerEm;
    }, 0);
  }

  async draw(page: PDFPage, text: string, at: { x: number; y: number; size: number; bold?: boolean }) {
    let x = at.x;
    for (const { font: name, text: part } of this.split(text)) {
      if (!name) {
        const font = at.bold ? this.bold : this.regular;
        page.drawText(part, { x, y: at.y, size: at.size, font });
        x += font.widthOfTextAtSize(part, at.size);
        continue;
      }
      x = this.drawShaped(page, part, name, await this.embed(name), { ...at, x });
    }
  }

  private async embed(name: string): Promise<PDFFont> {
    let font = this.embedded.get(name);
    if (!font) {
      // Only the letters that are used go into the file.
      font = await this.doc.embedFont(fontFile(name).bytes, { subset: true });
      this.embedded.set(name, font);
    }
    return font;
  }

  private drawShaped(
    page: PDFPage,
    text: string,
    name: string,
    font: PDFFont,
    at: { x: number; y: number; size: number },
  ): number {
    const shaping = fontFile(name).font;
    const { positions } = shaping.layout(text);
    const codes = font.encodeText(text).asString().match(/.{4}/g) ?? [];
    const scale = at.size / shaping.unitsPerEm;
    const key = page.node.newFontDictionary(font.name, font.ref);
    page.pushOperators(beginText(), setFontAndSize(key, at.size));
    let x = at.x;
    positions.forEach((position, i) => {
      page.pushOperators(
        setTextMatrix(1, 0, 0, 1, x + position.xOffset * scale, at.y + position.yOffset * scale),
        showText(PDFHexString.of(codes[i])),
      );
      x += position.xAdvance * scale;
    });
    page.pushOperators(endText());
    return x;
  }

  /** Splits text into parts with one font each. No name means the standard font. */
  private split(text: string): Array<{ font: string | null; text: string }> {
    const parts: Array<{ font: string | null; text: string }> = [];
    const clean = text.normalize('NFC').replace(/\p{Cc}+/gu, ' ');
    for (const letter of clean) {
      const code = letter.codePointAt(0)!;
      const last = parts.at(-1);
      const has = (font: string | null) =>
        font === null
          ? this.westernLetters.has(code)
          : fontFile(font).font.hasGlyphForCodePoint(code);
      // Spaces between two Indian words stay with them.
      if (last && (JOINS_PREVIOUS.test(letter) || letter === ' ') && has(last.font)) {
        last.text += letter;
        continue;
      }
      const font = has(null) ? null : FONT_FILES.find((name) => has(name));
      if (font === undefined) {
        this.hasMissingLetters ||= !JOINS_PREVIOUS.test(letter);
        continue;
      }
      if (last && last.font === font) last.text += letter;
      else parts.push({ font, text: letter });
    }
    return parts;
  }
}
