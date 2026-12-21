import { ConfigService } from '@nestjs/config';
import { MalwareScannerService } from '../../src/modules/documents/malware-scanner.service';

function buildMinimalZip(entryNames: string[]): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const name of entryNames) {
    const nameBuf = Buffer.from(name, 'utf8');
    const localHeader = Buffer.alloc(30 + nameBuf.length);
    localHeader.writeUInt32LE(0x04034b50, 0);
    nameBuf.copy(localHeader, 30);
    localHeader.writeUInt16LE(nameBuf.length, 26);

    const cdHeader = Buffer.alloc(46 + nameBuf.length);
    cdHeader.writeUInt32LE(0x02014b50, 0);
    cdHeader.writeUInt16LE(nameBuf.length, 28);
    cdHeader.writeUInt32LE(offset, 42);
    nameBuf.copy(cdHeader, 46);

    localParts.push(localHeader);
    cdParts.push(cdHeader);
    offset += localHeader.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entryNames.length, 8);
  eocd.writeUInt16LE(entryNames.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

describe('MalwareScannerService (Magic-Byte, ZIP Central Directory & Threat Quarantine)', () => {
  const makeScanner = (mode: 'dev_signature' | 'clamav' = 'dev_signature') =>
    new MalwareScannerService({
      get: (key: string, def?: unknown) => {
        if (key === 'SCANNER_MODE') return mode;
        return def;
      },
    } as unknown as ConfigService);

  it('accepts valid PDF and real OOXML ZIP DOCX containers cleanly', async () => {
    const scanner = makeScanner('dev_signature');

    const pdfRes = await scanner.scanBuffer(
      Buffer.from('%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF', 'utf8'),
      'pdf',
    );
    expect(pdfRes).toEqual({ verdict: 'CLEAN', detectedMime: 'application/pdf' });

    const validDocx = buildMinimalZip(['[Content_Types].xml', 'word/document.xml']);
    const docxRes = await scanner.scanBuffer(validDocx, 'docx');
    expect(docxRes).toEqual({
      verdict: 'CLEAN',
      detectedMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
  });

  it('rejects mismatched/spoofed headers and forged non-ZIP PK buffers', async () => {
    const scanner = makeScanner('dev_signature');

    const fakePdf = await scanner.scanBuffer(
      Buffer.from('PNG\r\nnot-actually-a-pdf', 'utf8'),
      'pdf',
    );
    expect(fakePdf.verdict).toBe('REJECTED');

    // Forged PK + string bytes without real Central Directory must be REJECTED
    const forgedZip = Buffer.concat([
      Buffer.from([0x50, 0x4b, 0x03, 0x04]),
      Buffer.from(' [Content_Types].xml word/document.xml ', 'ascii'),
    ]);
    expect((await scanner.scanBuffer(forgedZip, 'docx')).verdict).toBe('REJECTED');

    const fakeCsv = await scanner.scanBuffer(Buffer.from('<html><body/></html>', 'utf8'), 'csv');
    expect(fakeCsv.verdict).toBe('REJECTED');
  });

  it('quarantines EICAR signature, PE executables, PDF JS, and Office VBA macros', async () => {
    const scanner = makeScanner('dev_signature');

    const eicar = await scanner.scanBuffer(
      Buffer.from('X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*', 'ascii'),
      'csv',
    );
    expect(eicar.verdict).toBe('QUARANTINED');

    const exe = await scanner.scanBuffer(Buffer.from('MZ\x90\x00executable', 'latin1'), 'pdf');
    expect(exe.verdict).toBe('QUARANTINED');

    const jsPdf = await scanner.scanBuffer(
      Buffer.from('%PDF-1.7\n<< /OpenAction << /JS (app.alert(1)) >> >>', 'utf8'),
      'pdf',
    );
    expect(jsPdf.verdict).toBe('QUARANTINED');

    const macroXlsx = buildMinimalZip([
      '[Content_Types].xml',
      'xl/workbook.xml',
      'xl/vbaProject.bin',
    ]);
    const macroRes = await scanner.scanBuffer(macroXlsx, 'xlsx');
    expect(macroRes.verdict).toBe('QUARANTINED');
  });

  it('rejects ZIP Central Directories claiming excessive entries (>10,000)', async () => {
    const scanner = makeScanner('dev_signature');
    const manyEntries = ['[Content_Types].xml', 'word/document.xml'];
    for (let i = manyEntries.length; i < 10_001; i += 1) {
      manyEntries.push(`word/part-${i}.xml`);
    }
    const bloatedDocx = buildMinimalZip(manyEntries);
    const res = await scanner.scanBuffer(bloatedDocx, 'docx');
    expect(res.verdict).toBe('REJECTED');
  });
});
