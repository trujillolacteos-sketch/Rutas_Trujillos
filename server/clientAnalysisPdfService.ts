import PDFDocument from 'pdfkit';
import type { ClientAnalysisPayload, ClientAnalysisItem, ClientHealthStatusKey } from './clientAnalysisService.ts';

const STATUS_COLORS: Record<
  ClientHealthStatusKey,
  { bg: string; text: string; border: string; short: string }
> = {
  activo: { bg: '#D1FAE5', text: '#065F46', border: '#6EE7B7', short: 'Activo (0-14d)' },
  en_riesgo: { bg: '#FEF3C7', text: '#92400E', border: '#FCD34D', short: 'En Riesgo (15-29d)' },
  critico: { bg: '#FECDD3', text: '#9F1239', border: '#FDA4AF', short: 'Crítico (30-59d)' },
  dormido: { bg: '#CBD5E1', text: '#1E293B', border: '#94A3B8', short: 'Dormido (60-200d)' },
  sin_venta: { bg: '#E2E8F0', text: '#334155', border: '#94A3B8', short: 'Sin Venta (200d)' },
  zona_apagada: { bg: '#EDE9FE', text: '#5B21B6', border: '#C4B5FD', short: 'Zona Apagada' },
};

const SALES_SHORT: Record<string, string> = {
  activo: 'Activo',
  en_riesgo: 'En Riesgo',
  critico: 'Crítico',
  dormido: 'Dormido',
  sin_venta: 'Sin Venta',
};

let cachedPdf: { generatedAt: string; buffer: Buffer } | null = null;

function cleanText(val: any): string {
  // Helvetica estándar soporta ISO-8859-1 (acentos/ñ incluidos); reemplaza caracteres fuera de rango
  return String(val ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '-')
    .replace(/[^\x20-\x7E\xA0-\xFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function fmtMoney(n: number): string {
  return '$' + Math.round(Number(n) || 0).toLocaleString('en-US');
}

function drawCheckmark(doc: PDFKit.PDFDocument, cx: number, cy: number) {
  doc
    .save()
    .lineWidth(1.4)
    .strokeColor('#1D4ED8')
    .moveTo(cx - 3.5, cy + 0.5)
    .lineTo(cx - 1, cy + 3)
    .lineTo(cx + 4, cy - 3)
    .stroke()
    .restore();
}

export async function generateClientAnalysisPdfBuffer(
  payload: ClientAnalysisPayload
): Promise<Buffer> {
  if (cachedPdf && cachedPdf.generatedAt === payload.generatedAt) {
    return cachedPdf.buffer;
  }

  return await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'LETTER',
      layout: 'landscape',
      margins: { top: 24, bottom: 24, left: 24, right: 24 },
      bufferPages: true,
      info: {
        Title: 'Depuración y Análisis de Clientes (200 días) — Lácteos Trujillos',
        Author: 'Lácteos Trujillos',
        Subject: `Análisis de cartera ${payload.windowDays} días + Zonas Apagadas`,
      },
    });

    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('error', reject);
    doc.on('end', () => {
      const buffer = Buffer.concat(chunks);
      cachedPdf = { generatedAt: payload.generatedAt, buffer };
      resolve(buffer);
    });

    const pageW = doc.page.width; // 792
    const pageH = doc.page.height; // 612
    const marginX = 24;
    const contentW = pageW - marginX * 2; // 744

    // =====================================================================
    // PÁGINA 1: RESUMEN EJECUTIVO (200 DÍAS + ZONAS APAGADAS)
    // =====================================================================
    doc.roundedRect(marginX, 24, contentW, 46, 6).fill('#1E3A8A');
    doc
      .fillColor('#FFFFFF')
      .font('Helvetica-Bold')
      .fontSize(13)
      .text(
        `ANALISIS Y DEPURACION DE CLIENTES (${payload.windowDays} DIAS) — LACTEOS TRUJILLOS`,
        marginX + 12,
        32,
        { width: contentW - 24 }
      );
    doc
      .fillColor('#E2E8F0')
      .font('Helvetica')
      .fontSize(8)
      .text(
        cleanText(
          `Periodo: ${payload.windowStartDate} al ${payload.windowEndDate} (${payload.windowDays} dias)  |  Corte: ${payload.generatedAtMx}  |  Zonas Apagadas: ${payload.disabledZones.join(', ') || 'Ninguna'}  |  Auto: Domingos 12:00 PM (CDMX)`
        ),
        marginX + 12,
        50,
        { width: contentW - 24 }
      );

    // 6 KPI Cards
    const s = payload.summary;
    const cards: Array<{ label: string; sub: string; val: number; bg: string; text: string; border: string }> = [
      { label: 'ACTIVOS', sub: '0 - 14 dias', val: s.byStatus.activo, bg: '#ECFDF5', text: '#065F46', border: '#6EE7B7' },
      { label: 'EN RIESGO', sub: '15 - 29 dias', val: s.byStatus.en_riesgo, bg: '#FFFBEB', text: '#92400E', border: '#FCD34D' },
      { label: 'CRITICOS', sub: '30 - 59 dias', val: s.byStatus.critico, bg: '#FFF1F2', text: '#9F1239', border: '#FDA4AF' },
      { label: 'DORMIDOS', sub: '60 - 200 dias', val: s.byStatus.dormido, bg: '#F1F5F9', text: '#1E293B', border: '#94A3B8' },
      { label: 'SIN VENTA', sub: '>200d o nunca', val: s.byStatus.sin_venta, bg: '#F4F4F5', text: '#3F3F46', border: '#A1A1AA' },
      {
        label: 'ZONA APAGADA',
        sub: cleanText(payload.disabledZones.join(', ') || 'Ninguna'),
        val: s.byStatus.zona_apagada,
        bg: '#F5F3FF',
        text: '#5B21B6',
        border: '#C4B5FD',
      },
    ];

    const cardGap = 8;
    const cardW = (contentW - cardGap * (cards.length - 1)) / cards.length;
    const cardY = 80;
    cards.forEach((c, idx) => {
      const x = marginX + idx * (cardW + cardGap);
      doc.roundedRect(x, cardY, cardW, 50, 5).fillAndStroke(c.bg, c.border);
      doc.fillColor(c.text).font('Helvetica-Bold').fontSize(7.5).text(c.label, x + 7, cardY + 7, { width: cardW - 14 });
      const pct = s.totalClients > 0 ? Math.round((c.val / s.totalClients) * 100) : 0;
      doc.fillColor(c.text).font('Helvetica-Bold').fontSize(15).text(`${c.val}`, x + 7, cardY + 18);
      doc.fillColor(c.text).font('Helvetica').fontSize(7.5).text(`(${pct}%)`, x + 46, cardY + 24);
      doc
        .fillColor(c.text)
        .font('Helvetica')
        .fontSize(6.8)
        .text(c.sub, x + 7, cardY + 37, { width: cardW - 14, ellipsis: true, lineBreak: false });
    });

    // Tabla Resumen por Ruta
    let curY = 142;
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(9.5).text('RESUMEN POR RUTA Y CATEGORIA (200 DIAS)', marginX, curY);
    curY += 14;

    const rCols = [
      { label: 'Ruta / Grupo', w: 124, align: 'left' as const },
      { label: 'Activo\n(0-14d)', w: 68, align: 'center' as const, fill: '#D1FAE5' },
      { label: 'En Riesgo\n(15-29d)', w: 72, align: 'center' as const, fill: '#FEF3C7' },
      { label: 'Critico\n(30-59d)', w: 68, align: 'center' as const, fill: '#FECDD3' },
      { label: 'Dormido\n(60-200d)', w: 74, align: 'center' as const, fill: '#CBD5E1' },
      { label: 'Sin Venta\n(200d)', w: 74, align: 'center' as const, fill: '#E2E8F0' },
      { label: 'Zona\nApagada', w: 74, align: 'center' as const, fill: '#EDE9FE' },
      { label: 'Total', w: 62, align: 'center' as const },
      { label: 'Ventas 200d', w: 128, align: 'right' as const },
    ];

    // Header row
    let cx = marginX;
    doc.rect(marginX, curY, contentW, 24).fill('#1E3A8A');
    rCols.forEach((col) => {
      doc
        .fillColor('#FFFFFF')
        .font('Helvetica-Bold')
        .fontSize(7.5)
        .text(col.label, cx + 4, curY + 4, { width: col.w - 8, align: col.align });
      cx += col.w;
    });
    curY += 24;

    s.byRoute.forEach((r, idx) => {
      const rowH = 20;
      const bg = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
      let x = marginX;
      const vals = [
        cleanText(r.routeName),
        String(r.activo),
        String(r.en_riesgo),
        String(r.critico),
        String(r.dormido),
        String(r.sin_venta),
        String(r.zona_apagada),
        String(r.total),
        fmtMoney(r.salesVolume200d),
      ];
      rCols.forEach((col, ci) => {
        doc.rect(x, curY, col.w, rowH).fillAndStroke(col.fill || bg, '#CBD5E1');
        doc
          .fillColor('#0F172A')
          .font(ci === 0 || ci === 7 || ci === 8 ? 'Helvetica-Bold' : 'Helvetica')
          .fontSize(8.5)
          .text(vals[ci], x + 4, curY + 6, { width: col.w - 8, align: col.align });
        x += col.w;
      });
      curY += rowH;
    });

    // Total Row
    {
      const rowH = 22;
      let x = marginX;
      const vals = [
        'TOTAL GENERAL',
        String(s.byStatus.activo),
        String(s.byStatus.en_riesgo),
        String(s.byStatus.critico),
        String(s.byStatus.dormido),
        String(s.byStatus.sin_venta),
        String(s.byStatus.zona_apagada),
        String(s.totalClients),
        fmtMoney(s.salesVolume200dTotal),
      ];
      rCols.forEach((col, ci) => {
        doc.rect(x, curY, col.w, rowH).fillAndStroke('#1E3A8A', '#1E3A8A');
        doc
          .fillColor('#FFFFFF')
          .font('Helvetica-Bold')
          .fontSize(8.5)
          .text(vals[ci], x + 4, curY + 6, { width: col.w - 8, align: col.align });
        x += col.w;
      });
      curY += rowH + 14;
    }

    // Desglose Zonas Apagadas
    if (s.disabledZonesBreakdown.length > 0) {
      doc
        .fillColor('#5B21B6')
        .font('Helvetica-Bold')
        .fontSize(9.5)
        .text(`DESGLOSE DE ZONAS APAGADAS (${s.disabledZoneClients} CLIENTES — ESTATUS REAL DE COMPRAS)`, marginX, curY);
      curY += 14;

      const dzCols = [
        { label: 'Zona Apagada', w: 150, align: 'left' as const },
        { label: 'Activo', w: 72, align: 'center' as const },
        { label: 'En Riesgo', w: 78, align: 'center' as const },
        { label: 'Critico', w: 72, align: 'center' as const },
        { label: 'Dormido', w: 78, align: 'center' as const },
        { label: 'Sin Venta (200d)', w: 94, align: 'center' as const },
        { label: 'Total', w: 72, align: 'center' as const },
        { label: 'Ventas 200d', w: 128, align: 'right' as const },
      ];
      let x = marginX;
      doc.rect(marginX, curY, contentW, 20).fill('#5B21B6');
      dzCols.forEach((col) => {
        doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(7.5).text(col.label, x + 4, curY + 6, { width: col.w - 8, align: col.align });
        x += col.w;
      });
      curY += 20;

      s.disabledZonesBreakdown.forEach((dz) => {
        let rx = marginX;
        const vals = [
          cleanText(dz.zone),
          String(dz.activo),
          String(dz.en_riesgo),
          String(dz.critico),
          String(dz.dormido),
          String(dz.sin_venta),
          String(dz.total),
          fmtMoney(dz.salesVolume200d),
        ];
        dzCols.forEach((col, ci) => {
          doc.rect(rx, curY, col.w, 19).fillAndStroke('#F5F3FF', '#DDD6FE');
          doc
            .fillColor('#1E1B4B')
            .font(ci === 0 || ci === 6 ? 'Helvetica-Bold' : 'Helvetica')
            .fontSize(8.2)
            .text(vals[ci], rx + 4, curY + 5, { width: col.w - 8, align: col.align });
          rx += col.w;
        });
        curY += 19;
      });
      curY += 14;
    }

    // Instrucciones para repartidores
    const boxH = Math.max(82, pageH - 36 - curY);
    if (curY + 65 < pageH - 24) {
      doc.roundedRect(marginX, curY, contentW, Math.min(boxH, 108), 6).fillAndStroke('#F8FAFC', '#CBD5E1');
      doc
        .fillColor('#1E3A8A')
        .font('Helvetica-Bold')
        .fontSize(8.5)
        .text('INSTRUCCIONES PARA REPARTIDORES Y SUPERVISION (CADA RUTA Y ZONA APAGADA INICIA EN HOJA NUEVA)', marginX + 10, curY + 8);
      const tips = [
        '1. Los clientes de cada ruta aparecen ordenados de mayor urgencia arriba (Sin Venta 200d, Dormidos, Criticos, En Riesgo) y Activos abajo.',
        '2. En las columnas L, M, Mi, J, V, S la palomita azul indica el dia que actualmente tiene programado su surtido.',
        '3. Los clientes en Zonas Apagadas (ej. Guadalajara, Zacatecas) se agrupan en su propia seccion final con su estatus comercial subyacente.',
        '4. En "Se atiende? / Notas" anota SI, NO o CERRO y confirma si el dia de surtido es correcto (ej. "OK", "Cambiar a Jueves", "Cada 15 dias").',
      ];
      let ty = curY + 23;
      tips.forEach((t) => {
        doc.fillColor('#334155').font('Helvetica').fontSize(7.8).text(t, marginX + 10, ty, { width: contentW - 20 });
        ty += 15;
      });
    }

    // =====================================================================
    // SECCIONES POR RUTA + SECCION ZONA APAGADA
    // =====================================================================
    const sections: Array<{ title: string; items: ClientAnalysisItem[]; isDisabledSection?: boolean }> = [
      { title: 'Ruta 1', items: payload.clients.filter((c) => !c.isDisabledZone && c.routeName === 'Ruta 1') },
      { title: 'Ruta 2', items: payload.clients.filter((c) => !c.isDisabledZone && c.routeName === 'Ruta 2') },
      { title: 'Ruta 3', items: payload.clients.filter((c) => !c.isDisabledZone && c.routeName === 'Ruta 3') },
      { title: 'Sin Ruta', items: payload.clients.filter((c) => !c.isDisabledZone && c.routeName === 'Sin Ruta') },
      {
        title: `Zona Apagada (${payload.disabledZones.join(', ') || 'Deshabilitadas'})`,
        items: payload.clients.filter((c) => c.isDisabledZone),
        isDisabledSection: true,
      },
    ].filter((sec) => sec.items.length > 0);

    // Columnas tabla detalle (total width = 744)
    const dCols = [
      { key: 'num', label: '#', w: 22 },
      { key: 'name', label: 'Cliente', w: 138 },
      { key: 'addr', label: 'Zona y Direccion', w: 162 },
      { key: 'L', label: 'L', w: 16 },
      { key: 'M', label: 'M', w: 16 },
      { key: 'Mi', label: 'Mi', w: 16 },
      { key: 'J', label: 'J', w: 16 },
      { key: 'V', label: 'V', w: 16 },
      { key: 'S', label: 'S', w: 16 },
      { key: 'last', label: 'Ult. Venta', w: 62 },
      { key: 'sales', label: 'Venta 200d', w: 54 },
      { key: 'status', label: 'Categoria (200d)', w: 94 },
      { key: 'notes', label: 'Se atiende? / Dia / Notas', w: 116 },
    ];

    const drawSectionHeader = (secTitle: string, count: number, isDisabled?: boolean): number => {
      const bannerColor = isDisabled ? '#5B21B6' : '#1E3A8A';
      doc.rect(marginX, 24, contentW, 22).fill(bannerColor);
      doc
        .fillColor('#FFFFFF')
        .font('Helvetica-Bold')
        .fontSize(9.5)
        .text(cleanText(`${secTitle.toUpperCase()} — ${count} CLIENTES`), marginX + 8, 30, { width: 420 });
      doc
        .fillColor('#E2E8F0')
        .font('Helvetica')
        .fontSize(7.5)
        .text(
          cleanText(`Ventana ${payload.windowDays}d (${payload.windowStartDate} a ${payload.windowEndDate}) | Corte: ${payload.generatedAtMx}`),
          marginX + 410,
          31,
          { width: contentW - 418, align: 'right' }
        );

      const thY = 46;
      let x = marginX;
      doc.rect(marginX, thY, contentW, 18).fill('#334155');
      dCols.forEach((col) => {
        doc.rect(x, thY, col.w, 18).strokeColor('#475569').lineWidth(0.5).stroke();
        doc
          .fillColor('#FFFFFF')
          .font('Helvetica-Bold')
          .fontSize(6.8)
          .text(col.label, x + 2, thY + 5, { width: col.w - 4, align: 'center', lineBreak: false });
        x += col.w;
      });
      return thY + 18;
    };

    const DAY_KEYS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

    sections.forEach((sec) => {
      doc.addPage({ size: 'LETTER', layout: 'landscape', margins: { top: 24, bottom: 24, left: 24, right: 24 } });
      let y = drawSectionHeader(sec.title, sec.items.length, sec.isDisabledSection);

      sec.items.forEach((item, idx) => {
        const rowH = 22;
        if (y + rowH > pageH - 28) {
          doc.addPage({ size: 'LETTER', layout: 'landscape', margins: { top: 24, bottom: 24, left: 24, right: 24 } });
          y = drawSectionHeader(`${sec.title} (cont.)`, sec.items.length, sec.isDisabledSection);
        }

        const bg = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
        const stStyle = STATUS_COLORS[item.statusKey] || STATUS_COLORS.sin_venta;
        const zoneLabel = item.isDisabledZone ? item.disabledZoneMatch || item.city : item.city;
        const addrLine = cleanText(`${zoneLabel} · ${item.address}`);
        const lastSaleTop = item.lastSaleDate ? item.lastSaleDate : 'Sin compras';
        const lastSaleSub = item.daysSinceLastSale !== null ? `hace ${item.daysSinceLastSale}d` : '';

        let x = marginX;
        dCols.forEach((col) => {
          let cellFill = bg;
          if (col.key === 'notes') cellFill = '#FFFBEB';
          else if (col.key === 'status') cellFill = stStyle.bg;

          doc.rect(x, y, col.w, rowH).fillAndStroke(cellFill, '#CBD5E1');

          if (col.key === 'num') {
            doc.fillColor('#64748B').font('Helvetica').fontSize(7).text(String(idx + 1), x + 1, y + 7, { width: col.w - 2, align: 'center' });
          } else if (col.key === 'name') {
            doc
              .fillColor('#0F172A')
              .font('Helvetica-Bold')
              .fontSize(7.1)
              .text(cleanText(item.name), x + 3, y + 4, { width: col.w - 6, height: rowH - 4, ellipsis: true });
          } else if (col.key === 'addr') {
            doc
              .fillColor('#334155')
              .font('Helvetica')
              .fontSize(6.6)
              .text(addrLine, x + 3, y + 4, { width: col.w - 6, height: rowH - 4, ellipsis: true });
          } else if (['L', 'M', 'Mi', 'J', 'V', 'S'].includes(col.key)) {
            const dIdx = ['L', 'M', 'Mi', 'J', 'V', 'S'].indexOf(col.key);
            if (item.scheduledDays.includes(DAY_KEYS[dIdx])) {
              drawCheckmark(doc, x + col.w / 2, y + rowH / 2);
            }
          } else if (col.key === 'last') {
            doc
              .fillColor('#0F172A')
              .font('Helvetica-Bold')
              .fontSize(6.8)
              .text(lastSaleTop, x + 2, y + 4, { width: col.w - 4, align: 'center', lineBreak: false });
            if (lastSaleSub) {
              doc
                .fillColor('#64748B')
                .font('Helvetica')
                .fontSize(6.2)
                .text(lastSaleSub, x + 2, y + 13, { width: col.w - 4, align: 'center', lineBreak: false });
            }
          } else if (col.key === 'sales') {
            doc
              .fillColor('#0F172A')
              .font('Helvetica-Bold')
              .fontSize(6.9)
              .text(fmtMoney(item.salesVolume200d), x + 2, y + 4, { width: col.w - 4, align: 'right', lineBreak: false });
            doc
              .fillColor('#64748B')
              .font('Helvetica')
              .fontSize(6.1)
              .text(`${item.ordersCount200d} ped.`, x + 2, y + 13, { width: col.w - 4, align: 'right', lineBreak: false });
          } else if (col.key === 'status') {
            doc
              .fillColor(stStyle.text)
              .font('Helvetica-Bold')
              .fontSize(6.8)
              .text(cleanText(stStyle.short), x + 2, item.isDisabledZone ? y + 4 : y + 7, {
                width: col.w - 4,
                align: 'center',
                lineBreak: false,
              });
            if (item.isDisabledZone) {
              const subSt = SALES_SHORT[item.salesStatusKey] || item.salesStatusLabel;
              doc
                .fillColor('#4C1D95')
                .font('Helvetica')
                .fontSize(6)
                .text(cleanText(`(${subSt})`), x + 2, y + 13, { width: col.w - 4, align: 'center', lineBreak: false });
            }
          } else if (col.key === 'notes') {
            doc
              .fillColor('#94A3B8')
              .font('Helvetica')
              .fontSize(6.2)
              .text('[ ] SI  [ ] NO  [ ] CERRO', x + 3, y + 7, { width: col.w - 6, align: 'left', lineBreak: false });
          }

          x += col.w;
        });

        y += rowH;
      });
    });

    // Pie de página con numeración (sin provocar saltos de página automáticos)
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      const savedBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc
        .fillColor('#64748B')
        .font('Helvetica')
        .fontSize(6.8)
        .text(
          cleanText(
            `Lacteos Trujillos - Analisis de Clientes (${payload.windowDays} dias + Zonas Apagadas) | Corte: ${payload.generatedAtMx} | Pagina ${i + 1} de ${range.count}`
          ),
          marginX,
          pageH - 16,
          { width: contentW, align: 'right', lineBreak: false }
        );
      doc.page.margins.bottom = savedBottom;
    }

    doc.end();
  });
}
