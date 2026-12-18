/**
 * file-types.js — configurable registry of document file types.
 *
 * To support a new format, add one entry to TYPES (and, if needed, a GROUP).
 *   ext      lower-case extension without the dot
 *   group    key into GROUPS (drives icon, colour and the "Type" filter)
 *   mime     canonical MIME type used when the file is previewed/downloaded
 *   accept   other MIME types browsers report for this extension
 *   preview  'image' | 'pdf' | 'text' | 'markdown' | 'csv' | 'zip' | 'none'
 *   magic    optional signature check on the first bytes (rejects mislabelled files)
 */
OWT.fileTypes = (() => {
  const GROUPS = {
    image: { label: 'Images', icon: 'fileImage', tone: 'teal' },
    text: { label: 'Text', icon: 'file', tone: 'muted' },
    markdown: { label: 'Markdown', icon: 'fileCode', tone: 'muted' },
    pdf: { label: 'PDF', icon: 'file', tone: 'danger' },
    word: { label: 'Word', icon: 'file', tone: 'primary' },
    excel: { label: 'Excel / CSV', icon: 'fileSpreadsheet', tone: 'success' },
    presentation: { label: 'Presentations', icon: 'presentation', tone: 'warning' },
    archive: { label: 'Archives', icon: 'fileArchive', tone: 'purple' },
  };

  const SIG = {
    png: [0x89, 0x50, 0x4e, 0x47],
    jpg: [0xff, 0xd8, 0xff],
    gif: [0x47, 0x49, 0x46, 0x38],
    pdf: [0x25, 0x50, 0x44, 0x46],      // %PDF
    zip: [0x50, 0x4b],                   // PK (zip, docx, xlsx, pptx)
    ole: [0xd0, 0xcf, 0x11, 0xe0],       // legacy doc, xls, ppt
    riff: [0x52, 0x49, 0x46, 0x46],      // webp container
  };

  const OFFICE = 'application/vnd.openxmlformats-officedocument';
  const TYPES = [
    { ext: 'png', group: 'image', mime: 'image/png', preview: 'image', magic: SIG.png },
    { ext: 'jpg', group: 'image', mime: 'image/jpeg', preview: 'image', magic: SIG.jpg },
    { ext: 'jpeg', group: 'image', mime: 'image/jpeg', preview: 'image', magic: SIG.jpg },
    { ext: 'gif', group: 'image', mime: 'image/gif', preview: 'image', magic: SIG.gif },
    { ext: 'svg', group: 'image', mime: 'image/svg+xml', preview: 'image' },
    { ext: 'webp', group: 'image', mime: 'image/webp', preview: 'image', magic: SIG.riff },
    { ext: 'txt', group: 'text', mime: 'text/plain', preview: 'text' },
    { ext: 'log', group: 'text', mime: 'text/plain', accept: ['text/x-log'], preview: 'text' },
    { ext: 'md', group: 'markdown', mime: 'text/markdown', accept: ['text/x-markdown', 'text/plain'], preview: 'markdown' },
    { ext: 'markdown', group: 'markdown', mime: 'text/markdown', accept: ['text/x-markdown', 'text/plain'], preview: 'markdown' },
    { ext: 'pdf', group: 'pdf', mime: 'application/pdf', preview: 'pdf', magic: SIG.pdf },
    { ext: 'doc', group: 'word', mime: 'application/msword', preview: 'none', magic: SIG.ole },
    { ext: 'docx', group: 'word', mime: `${OFFICE}.wordprocessingml.document`, preview: 'none', magic: SIG.zip },
    { ext: 'xls', group: 'excel', mime: 'application/vnd.ms-excel', preview: 'none', magic: SIG.ole },
    { ext: 'xlsx', group: 'excel', mime: `${OFFICE}.spreadsheetml.sheet`, preview: 'none', magic: SIG.zip },
    { ext: 'csv', group: 'excel', mime: 'text/csv', accept: ['application/vnd.ms-excel', 'text/plain', 'application/csv'], preview: 'csv' },
    { ext: 'ppt', group: 'presentation', mime: 'application/vnd.ms-powerpoint', preview: 'none', magic: SIG.ole },
    { ext: 'pptx', group: 'presentation', mime: `${OFFICE}.presentationml.presentation`, preview: 'none', magic: SIG.zip },
    { ext: 'zip', group: 'archive', mime: 'application/zip', accept: ['application/x-zip-compressed', 'application/x-zip'], preview: 'zip', magic: SIG.zip },
  ];
  const BY_EXT = Object.fromEntries(TYPES.map((t) => [t.ext, t]));
  // MIME types browsers report when they don't know the type — always tolerated.
  const GENERIC_MIME = ['', 'application/octet-stream', 'binary/octet-stream', 'application/x-unknown'];

  const extOf = (name) => {
    const m = /\.([^./\\]+)$/.exec(String(name || ''));
    return m ? m[1].toLowerCase() : '';
  };
  const get = (ext) => BY_EXT[String(ext || '').toLowerCase()] || null;
  /** Explorer-style type names shown in the Type column (fallback: "XYZ file"). */
  const LABELS = {
    png: 'PNG image', jpg: 'JPEG image', jpeg: 'JPEG image', gif: 'GIF image', svg: 'SVG image', webp: 'WebP image',
    txt: 'Text document', log: 'Log file', md: 'Markdown file', markdown: 'Markdown file', pdf: 'PDF document',
    doc: 'Word document', docx: 'Word document', xls: 'Excel workbook', xlsx: 'Excel workbook', csv: 'CSV file',
    ppt: 'PowerPoint presentation', pptx: 'PowerPoint presentation', zip: 'ZIP archive',
  };
  const typeLabel = (ext) => LABELS[String(ext || '').toLowerCase()] || `${String(ext || '').toUpperCase()} file`;
  const groupOf = (ext) => GROUPS[(get(ext) || {}).group] || { label: 'File', icon: 'file', tone: 'muted' };
  const acceptAttr = () => TYPES.map((t) => `.${t.ext}`).join(',');
  const listExtensions = () => TYPES.map((t) => t.ext.toUpperCase()).join(', ');

  async function headBytes(file, n = 8) {
    try { return new Uint8Array(await file.slice(0, n).arrayBuffer()); } catch (e) { return new Uint8Array(); }
  }

  /**
   * Validate a File before upload. Returns { ok, type, error }.
   * Checks: allowed extension, non-empty, size limit, MIME consistency, file signature.
   */
  async function validate(file, maxSize) {
    const ext = extOf(file.name);
    const type = get(ext);
    if (!type) return { ok: false, error: ext ? `.${ext} files aren't supported. Allowed: ${listExtensions()}.` : 'The file has no extension.' };
    if (!file.size) return { ok: false, type, error: 'The file is empty.' };
    if (file.size > maxSize) return { ok: false, type, error: `File is too large (${OWT.fileTypes.formatSize(file.size)}). The limit is ${OWT.fileTypes.formatSize(maxSize)}.` };
    const reported = String(file.type || '').toLowerCase();
    const allowed = [type.mime, ...(type.accept || [])];
    if (!GENERIC_MIME.includes(reported) && !allowed.includes(reported)) {
      return { ok: false, type, error: `The file reports type "${reported}", which doesn't match .${ext}.` };
    }
    if (type.magic) {
      const head = await headBytes(file, type.magic.length);
      if (!type.magic.every((b, i) => head[i] === b)) return { ok: false, type, error: `The content doesn't look like a valid .${ext} file.` };
    }
    return { ok: true, type };
  }

  function formatSize(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return `${b} B`;
    const units = ['KB', 'MB', 'GB', 'TB'];
    let v = b / 1024; let i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
  }

  return { GROUPS, TYPES, get, groupOf, extOf, validate, acceptAttr, listExtensions, formatSize, typeLabel };
})();
