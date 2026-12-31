/** The report as a Word file: real headings, a caption style, links that jump to sources, figures as SVG with a PNG behind each. */
import { day, esc, type Report } from './model';
import { OPEN, openText } from './explore';
import { png } from './raster';
import { svg } from './svg';
import { zip } from './zip';

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const EMU = 12700, WIDE = 468; // points between one-inch margins on Letter

const style = (id: string, name: string, p: string, r: string, next = 'Normal') => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="${next}"/><w:qFormat/><w:pPr>${p}</w:pPr><w:rPr>${r}</w:rPr></w:style>`;
const STYLES = `${XML}<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Calibri"/><w:color w:val="191919"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
  + '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
  + style('Title', 'Title', '<w:spacing w:after="60" w:line="240" w:lineRule="auto"/>', '<w:b/><w:sz w:val="44"/>')
  + style('Subtitle', 'Subtitle', '<w:spacing w:after="240"/>', '<w:color w:val="5F5F5F"/>')
  + style('Heading1', 'heading 1', '<w:keepNext/><w:spacing w:before="360" w:after="100"/><w:outlineLvl w:val="0"/>', '<w:b/><w:sz w:val="28"/>')
  + style('Notice', 'Notice', '<w:pBdr><w:left w:val="single" w:sz="24" w:space="8" w:color="F2A600"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="FFF6E5"/><w:spacing w:after="0"/><w:ind w:left="180"/>', '', 'Notice')
  + style('Flag', 'Flag', '<w:spacing w:after="140"/>', '<w:color w:val="5F5F5F"/><w:sz w:val="20"/>')
  + style('Caption', 'caption', '<w:spacing w:after="280"/>', '<w:color w:val="5F5F5F"/><w:sz w:val="20"/>')
  + style('Quote', 'Quote', '<w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="DCDCDC"/></w:pBdr><w:ind w:left="360"/>', '<w:sz w:val="20"/>')
  + '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="1F63B5"/><w:u w:val="single"/></w:rPr></w:style></w:styles>';

export function docx(r: Report): Buffer {
  const rels: string[] = [], media: Array<{ name: string; bytes: Buffer }> = [];
  const rel = (type: string, target: string, external = false) => { const id = `rId${rels.length + 1}`; rels.push(`<Relationship Id="${id}" Type="${REL}/${type}" Target="${esc(target)}"${external ? ' TargetMode="External"' : ''}/>`); return id; };
  rel('styles', 'styles.xml'); const footer = rel('footer', 'footer1.xml');
  const run = (s: string, pr = '') => `<w:r>${pr ? `<w:rPr>${pr}</w:rPr>` : ''}${s.split('\n').map((l) => `<w:t xml:space="preserve">${esc(l)}</w:t>`).join('<w:br/>')}</w:r>`;
  const p = (st: string, inner: string, extra = '') => `<w:p><w:pPr>${st ? `<w:pStyle w:val="${st}"/>` : ''}${extra}</w:pPr>${inner}</w:p>`;
  const cite = (ns: number[]) => ns.map((n) => `${run(' ')}<w:hyperlink w:anchor="source_${n}" w:history="1">${run(`[${n}]`, '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>`).join('');
  const picture = (f: Report['figures'][number]) => {
    const k = Math.min(1, WIDE / f.drawing.width), cx = Math.round(f.drawing.width * k * EMU), cy = Math.round(f.drawing.height * k * EMU);
    media.push({ name: `word/media/figure${f.n}.png`, bytes: png(f.drawing) }, { name: `word/media/figure${f.n}.svg`, bytes: Buffer.from(svg(f.drawing, f.alt)) });
    const a = rel('image', `media/figure${f.n}.png`), b = rel('image', `media/figure${f.n}.svg`), name = `id="${f.n}" name="Figure ${f.n}" descr="${esc(f.alt)}"`;
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr ${name}/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr ${name}/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${a}"><a:extLst><a:ext uri="{96DAC541-7B7A-43D3-8B79-37D633B846F1}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${b}"/></a:ext></a:extLst></a:blip><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  };
  const body = [
    p('Title', run(r.title)), p('Subtitle', run(day(r.made_at))),
    ...r.notices.map((x) => p('Notice', run(x))),
    ...r.sections.flatMap((s) => [p('Heading1', run(s.heading)), ...s.findings.flatMap((f) => [p('', run(f.text) + cite(f.cites), f.flags.length ? '<w:keepNext/><w:spacing w:after="0"/>' : ''), ...f.flags.map((x) => p('Flag', run(x)))])]),
    ...(r.figures.length ? [p('Heading1', run('Figures'))] : []),
    ...r.figures.flatMap((f) => [p('', picture(f), '<w:keepNext/><w:spacing w:after="80"/>'), p('Caption', run(`Figure ${f.n}. ${f.title}.`, '<w:b/>') + run(` ${f.caption}`) + cite(f.cites), f.open ? '<w:keepNext/><w:spacing w:after="60"/>' : ''), ...(f.open ? [p('Caption', `<w:hyperlink r:id="${rel('hyperlink', f.open.url, true)}" w:history="1">${run(OPEN, '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>${run(openText(f.open))}`)] : [])]),
    ...(r.sources.length ? [p('Heading1', run('Sources'))] : []),
    ...r.sources.flatMap((s) => [
      p('', `<w:bookmarkStart w:id="${s.n}" w:name="source_${s.n}"/>${run(`[${s.n}] `, '<w:b/>')}<w:bookmarkEnd w:id="${s.n}"/>${s.url ? `<w:hyperlink r:id="${rel('hyperlink', s.url, true)}" w:history="1">${run(s.name, '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>` : run(s.name, '<w:b/>')}${run(`, ${s.where}${s.private ? ' (private to the author)' : ''}`)}`, '<w:keepNext/><w:spacing w:after="60"/>'),
      p('Quote', run(s.quote)), ...s.notes.map((x) => p('Flag', run(x)))]),
    p('Heading1', run('How this was made')), p('Flag', run(r.method)),
    `<w:sectPr><w:footerReference w:type="default" r:id="${footer}"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr>`,
  ].join('');
  const part = (name: string, s: string) => ({ name, bytes: Buffer.from(s) });
  return zip([
    part('[Content_Types].xml', `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="svg" ContentType="image/svg+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`),
    part('_rels/.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`),
    part('docProps/core.xml', `${XML}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(r.title)}</dc:title><dc:creator>Explore</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${r.made_at.slice(0, 19)}Z</dcterms:created></cp:coreProperties>`),
    part('word/document.xml', `${XML}<w:document ${NS}><w:body>${body}</w:body></w:document>`),
    part('word/_rels/document.xml.rels', `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>`),
    part('word/styles.xml', STYLES),
    part('word/footer1.xml', `${XML}<w:ftr ${NS}><w:p><w:pPr><w:jc w:val="right"/></w:pPr>${['<w:t xml:space="preserve">Page </w:t>', '<w:fldChar w:fldCharType="begin"/>', '<w:instrText xml:space="preserve"> PAGE </w:instrText>', '<w:fldChar w:fldCharType="separate"/>', '<w:t>1</w:t>', '<w:fldChar w:fldCharType="end"/>'].map((x) => `<w:r><w:rPr><w:color w:val="5F5F5F"/><w:sz w:val="18"/></w:rPr>${x}</w:r>`).join('')}</w:p></w:ftr>`),
    ...media,
  ], new Date(r.made_at));
}
