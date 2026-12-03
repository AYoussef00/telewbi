// =========================================================================
// 📥📤 تصدير واستيراد تحصيل الموظفين لشركة محددة وشهر محدد (داخل شاشة "تحصيل الموظفين").
//
// التصدير: ملف Excel (قالب قابل للتعبئة) لموظفي "اضافة" بالشركة والشهر المختارين، بأعمدة:
//   اسم الموظف | رقم الهوية | المستحق | المبلغ المستلم | الحالة | تاريخ السداد | طريقة التحصيل | ملاحظات
//   مع قائمة منسدلة بعمود "طريقة التحصيل" بطرق التحصيل النشطة (من شاشة "أنواع التحصيل").
//   الأعمدة الرمادية للمرجعية فقط ولا تُستورد؛ البرتقالية قابلة للتعبئة.
//
// الاستيراد: يقرأ الملف، يطابق الصفوف برقم الهوية مع موظفي الشركة/الشهر، يعرض معاينة بما
// سيتغيّر، ثم يحفظ بجدول employee_collections بنفس منطق نافذة "تعديل بيانات التحصيل":
//   • الخلية الفارغة = بلا تغيير للقيمة الحالية.
//   • الحالة تُشتق: مدفوع إن كان المستحق > 0 والمستلم ≥ المستحق، وإلا غير مدفوع.
//   • المدفوع بالكامل يتطلب طريقة تحصيل (كما بنافذة "تعليم كمدفوع").
//   • صفوف "عدم المطالبة" أو المستحق صفر تُتجاهل.
//
// يعتمد على متغيرات/دوال collections.js العامة (currentMonthValue, localCollectionsCache,
// activeCollectionTypesCache, fetchAndRenderCollections) وعلى EmployeeSalaries وExcelJS وSheetJS.
// =========================================================================
(function () {
    const H = {
        name: 'اسم الموظف', nid: 'رقم الهوية', due: 'المستحق', received: 'المبلغ المستلم',
        status: 'الحالة', date: 'تاريخ السداد', method: 'طريقة التحصيل', notes: 'ملاحظات'
    };

    let companyCombo = null;
    let parsedRows = [];     // صفوف الملف المقروءة
    let previewItems = [];   // نتيجة المطابقة

    const $ = (id) => document.getElementById(id);

    function showMsg(text, kind) {
        const el = $('cioMsg');
        if (!el) return;
        el.textContent = text || '';
        el.className = 'salaries-msg' + (text ? ` show ${kind || 'info'}` : '');
    }

    function norm(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); }
    function money(n) { return (Number(n) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
    function pad(n) { return String(n).padStart(2, '0'); }

    // YYYY-MM-DD من قيمة تاريخ (نص ISO/timestamptz) بتوقيت الجهاز
    function isoToLocalYmd(value) {
        if (!value) return '';
        const s = String(value);
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
        const d = new Date(s);
        if (isNaN(d)) return s.split('T')[0];
        return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    }
    function ymdToDmy(ymd) { if (!ymd) return ''; const [y, m, d] = ymd.split('-'); return `${d}/${m}/${y}`; }

    // تحليل خلية تاريخ: رقم تسلسلي Excel، أو نص DD/MM/YYYY أو YYYY-MM-DD. يعيد { empty } أو { invalid } أو { value:'YYYY-MM-DD' }
    function parseDateCell(raw) {
        if (raw === null || raw === undefined || String(raw).trim() === '') return { empty: true };
        if (typeof raw === 'number') {
            if (!isFinite(raw) || raw < 1 || raw > 80000) return { invalid: true };
            const d = new Date(Math.round((raw - 25569) * 86400 * 1000));
            return { value: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}` };
        }
        const s = EmployeeSalaries.normalizeNationalId(raw).replace(/[.\\]/g, '/');
        let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
        let y, mo, d;
        if (m) { d = +m[1]; mo = +m[2]; y = +m[3]; }
        else if ((m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
        else return { invalid: true };
        const dt = new Date(y, mo - 1, d);
        if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return { invalid: true };
        return { value: `${y}-${pad(mo)}-${pad(d)}` };
    }

    // ---------------------------------------------------------------------
    // النافذة
    // ---------------------------------------------------------------------
    async function openModal() {
        const overlay = $('cioModal');
        if (!overlay) return;
        $('cioMonth').value = currentMonthValue;
        $('cioFile').value = '';
        parsedRows = []; previewItems = [];
        $('cioPreviewCard').style.display = 'none';
        $('cioImportBtn').disabled = true;
        showMsg('', '');
        overlay.classList.add('open');
        if (window.Permissions && Permissions.applyButtonGating) Permissions.applyButtonGating(overlay);

        if (!companyCombo) {
            companyCombo = EmployeeSalaries.createSearchableCombobox({
                inputId: 'cioCompanySearch', hiddenId: 'cioCompany', dropdownId: 'cioCompanyDropdown',
                emptyText: 'لا توجد شركات مطابقة', onChange: () => { refreshButtons(); rebuildPreview(); }
            });
            try {
                const companies = await EmployeeSalaries.fetchCompanies();
                companyCombo.setOptions(companies.map(c => ({ value: String(c.id), label: c.name || `شركة #${c.id}` })));
                companyCombo.enable('اكتب اسم الشركة للبحث أو اختر من القائمة...');
            } catch (error) {
                $('cioCompanySearch').placeholder = 'تعذّر تحميل الشركات';
                showMsg('تعذّر تحميل الشركات: ' + error.message, 'err');
            }
        }
        refreshButtons();
    }

    function closeModal() { const o = $('cioModal'); if (o) o.classList.remove('open'); }

    function refreshButtons() {
        const ok = !!(companyCombo && companyCombo.getValue() && $('cioMonth').value);
        $('cioExportBtn').disabled = !ok;
    }

    // يضمن أن بيانات جدول الصفحة (localCollectionsCache) تخص الشهر المختار بالنافذة — نفس منطق الحساب
    // (الرصيد، المستحق، عدم المطالبة...) بدل تكراره هنا. تغيير الشهر يُحدّث عرض الصفحة أيضاً.
    async function ensureMonthLoaded(month) {
        if (month === currentMonthValue) return;
        currentMonthValue = month;
        const picker = $('collectionMonthPicker');
        if (picker) picker.value = month;
        await fetchAndRenderCollections();
    }

    function companyRows(companyId) {
        return localCollectionsCache
            .filter(r => String(r.companyId) === String(companyId))
            .sort((a, b) => a.employeeName.localeCompare(b.employeeName, 'ar'));
    }

    // ---------------------------------------------------------------------
    // التصدير
    // ---------------------------------------------------------------------
    async function exportTemplate() {
        const companyId = companyCombo.getValue();
        const month = $('cioMonth').value;
        if (!companyId || !month) return;
        if (typeof ExcelJS === 'undefined') { showMsg('تعذّر تحميل مكتبة Excel. تحقق من الاتصال بالإنترنت ثم أعد المحاولة.', 'err'); return; }

        $('cioExportBtn').disabled = true;
        showMsg('جاري تجهيز الملف...', 'info');
        try {
            await ensureMonthLoaded(month);
            const rows = companyRows(companyId);
            if (rows.length === 0) { showMsg('لا يوجد موظفو «إضافة» لهذه الشركة لهم مستحق عن الشهر المختار.', 'err'); return; }

            const methods = (activeCollectionTypesCache || []).map(t => t.name);
            const wb = new ExcelJS.Workbook();
            const ws = wb.addWorksheet('التحصيل', { views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }] });
            ws.columns = [
                { header: H.name, key: 'name', width: 28 }, { header: H.nid, key: 'nid', width: 16 },
                { header: H.due, key: 'due', width: 14 }, { header: H.received, key: 'received', width: 16 },
                { header: H.status, key: 'status', width: 12 }, { header: H.date, key: 'date', width: 16 },
                { header: H.method, key: 'method', width: 20 }, { header: H.notes, key: 'notes', width: 30 }
            ];

            // ورقة مخفية بقائمة طرق التحصيل (مصدر القائمة المنسدلة؛ تدعم الأسماء التي تحوي فواصل)
            if (methods.length) {
                const lists = wb.addWorksheet('القوائم', { state: 'hidden' });
                methods.forEach((m, i) => { lists.getCell(i + 1, 1).value = m; });
            }

            const fillRef = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
            const fillEdit = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFDBA74' } };
            const editableCols = [4, 6, 7, 8];
            ws.getRow(1).eachCell((cell, col) => {
                cell.fill = editableCols.includes(col) ? fillEdit : fillRef;
                cell.font = { bold: true };
                cell.alignment = { horizontal: 'center', vertical: 'middle' };
            });

            rows.forEach((r, i) => {
                const rowNo = i + 2;
                const ymd = isoToLocalYmd(r.paidAt);
                const dateVal = ymd ? new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10))) : null;
                const row = ws.getRow(rowNo);
                row.getCell(1).value = r.employeeName;
                row.getCell(2).value = String(r.nationalId === '----' ? '' : r.nationalId);
                row.getCell(2).numFmt = '@'; // رقم الهوية كنص
                row.getCell(3).value = Number(r.dueAmount) || 0;
                row.getCell(4).value = Number(r.receivedAmount) || 0;
                row.getCell(5).value = r.status === 'paid' ? 'مدفوع' : 'غير مدفوع';
                row.getCell(6).value = dateVal;
                row.getCell(6).numFmt = 'dd/mm/yyyy';
                row.getCell(7).value = r.collectionTypeName || '';
                row.getCell(8).value = r.notes || '';
                [3, 4].forEach(c => { row.getCell(c).numFmt = '#,##0.00'; });
                [1, 2, 3, 5].forEach(c => { row.getCell(c).fill = fillRef; });
                if (methods.length) {
                    row.getCell(7).dataValidation = {
                        type: 'list', allowBlank: true, showErrorMessage: true,
                        errorTitle: 'طريقة التحصيل', error: 'اختر طريقة التحصيل من القائمة.',
                        formulae: [`'القوائم'!$A$1:$A$${methods.length}`]
                    };
                }
            });

            const buf = await wb.xlsx.writeBuffer();
            const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
            const safeCompany = companyCombo.getLabel().replace(/[\\/:*?"<>|]/g, '-').trim();
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = `التحصيل_${safeCompany}_${month}.xlsx`;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 2000);
            showMsg(`تم تصدير ${rows.length} موظف. عبّئ الأعمدة البرتقالية (المبلغ المستلم، تاريخ السداد، طريقة التحصيل، ملاحظات) ثم استورد الملف. الخلية الفارغة = بلا تغيير.`, 'ok');
        } catch (error) {
            console.error('تعذّر تصدير التحصيل:', error);
            showMsg('تعذّر تصدير الملف: ' + error.message, 'err');
        } finally {
            refreshButtons();
        }
    }

    // ---------------------------------------------------------------------
    // الاستيراد: قراءة الملف
    // ---------------------------------------------------------------------
    function handleFileChosen(event) {
        const file = event.target.files && event.target.files[0];
        parsedRows = [];
        if (!file) { rebuildPreview(); return; }
        if (typeof XLSX === 'undefined') { showMsg('تعذّر تحميل مكتبة قراءة Excel. تحقق من الاتصال ثم أعد المحاولة.', 'err'); return; }

        const reader = new FileReader();
        reader.onerror = () => showMsg('تعذّرت قراءة الملف.', 'err');
        reader.onload = (e) => {
            try {
                const wb = XLSX.read(new Uint8Array(e.target.result), { type: 'array' });
                const sheet = wb.Sheets[wb.SheetNames[0]];
                const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '' });

                let headerIdx = -1, cols = null;
                for (let i = 0; i < Math.min(matrix.length, 15); i++) {
                    const cells = matrix[i].map(norm);
                    const iId = cells.indexOf(H.nid), iRec = cells.indexOf(H.received);
                    if (iId !== -1 && iRec !== -1) {
                        headerIdx = i;
                        cols = { nid: iId, received: iRec, name: cells.indexOf(H.name), date: cells.indexOf(H.date), method: cells.indexOf(H.method), notes: cells.indexOf(H.notes) };
                        break;
                    }
                }
                if (headerIdx === -1) {
                    showMsg(`لم أجد عمودَي «${H.nid}» و«${H.received}». استخدم الملف المصدَّر من «تصدير» دون تغيير عناوين الأعمدة.`, 'err');
                    rebuildPreview();
                    return;
                }
                const cell = (row, idx) => (idx === -1 ? '' : row[idx]);
                for (let i = headerIdx + 1; i < matrix.length; i++) {
                    const row = matrix[i];
                    const nationalId = EmployeeSalaries.normalizeNationalId(row[cols.nid]);
                    if (!nationalId) continue;
                    parsedRows.push({
                        nationalId,
                        name: norm(cell(row, cols.name)),
                        received: EmployeeSalaries.parseSalaryCell(cell(row, cols.received)),
                        date: parseDateCell(cell(row, cols.date)),
                        method: norm(cell(row, cols.method)),
                        notes: norm(cell(row, cols.notes))
                    });
                }
                if (parsedRows.length === 0) showMsg('الملف لا يحتوي على أي صف بيانات (أرقام هوية).', 'err'); else showMsg('', '');
                rebuildPreview();
            } catch (err) {
                console.error('تعذّر تحليل الملف:', err);
                showMsg('تعذّر تحليل الملف: تأكد أنه ملف Excel أو CSV صالح.', 'err');
            }
        };
        reader.readAsArrayBuffer(file);
    }

    // ---------------------------------------------------------------------
    // المطابقة والمعاينة
    // ---------------------------------------------------------------------
    function findMethodId(name) {
        const key = EmployeeSalaries.normalizeSearchText(name);
        const t = (activeCollectionTypesCache || []).find(x => EmployeeSalaries.normalizeSearchText(x.name) === key);
        return t ? t.id : null;
    }

    async function rebuildPreview() {
        const card = $('cioPreviewCard');
        const importBtn = $('cioImportBtn');
        const companyId = companyCombo ? companyCombo.getValue() : '';
        const month = $('cioMonth').value;
        previewItems = [];
        importBtn.disabled = true;
        if (parsedRows.length === 0) { card.style.display = 'none'; return; }
        if (!companyId || !month) { card.style.display = 'none'; showMsg('اختر الشركة والشهر لعرض معاينة الملف.', 'info'); return; }

        try {
            await ensureMonthLoaded(month);
            const byNid = new Map();
            companyRows(companyId).forEach(r => {
                const nid = EmployeeSalaries.normalizeNationalId(r.nationalId);
                if (nid && !byNid.has(nid)) byNid.set(nid, r);
            });

            previewItems = parsedRows.map(p => {
                const row = byNid.get(p.nationalId);
                const item = { p, row, state: 'ok', label: 'سيُحدَّث', eff: null };
                item.displayName = (row && row.employeeName) || p.name || '';
                const bad = (label) => { item.state = 'bad'; item.label = label; return item; };
                const skip = (label) => { item.state = 'skip'; item.label = label; return item; };

                if (!row) return bad('غير موجود بالشركة/الشهر المختار');
                if (p.received.invalid) return bad('مبلغ مستلم غير صالح');
                if (p.date.invalid) return bad('تاريخ سداد غير صالح (استخدم DD/MM/YYYY)');
                let methodId = null;
                if (p.method) {
                    methodId = findMethodId(p.method);
                    if (methodId == null) return bad('طريقة تحصيل غير معروفة');
                }
                if (row.isNoClaim) return skip('عدم مطالبة — يُتجاهل');
                if (row.isAutoPaid) return skip('مستحق صفر — يُتجاهل');

                // الخلية الفارغة = بلا تغيير للقيمة الحالية
                const received = p.received.empty ? (Number(row.receivedAmount) || 0) : p.received.value;
                const paidYmd = p.date.empty ? isoToLocalYmd(row.paidAt) : p.date.value;
                const typeId = methodId != null ? methodId : (row.collectionTypeId || null);
                const notes = p.notes ? p.notes : (row.notes || '');
                const due = Number(row.dueAmount) || 0;
                const status = (due > 0 && received >= due) ? 'paid' : 'unpaid';
                item.eff = { received, paidYmd, typeId, notes, due, status };

                if (status === 'paid' && typeId == null) return bad('طريقة التحصيل مطلوبة للمدفوع بالكامل');

                const sameReceived = Math.abs(received - (Number(row.receivedAmount) || 0)) < 0.005;
                const sameDate = paidYmd === isoToLocalYmd(row.paidAt);
                const sameType = (typeId || null) === (row.collectionTypeId || null);
                const sameNotes = notes === (row.notes || '');
                if (sameReceived && sameDate && sameType && sameNotes) return skip('بلا تغيير');
                return item;
            });

            // نفس الموظف بأكثر من صف: يُعتمد آخر صف صالح فقط
            const lastOk = new Map();
            previewItems.forEach((it, i) => { if (it.state === 'ok') lastOk.set(it.p.nationalId, i); });
            previewItems.forEach((it, i) => { if (it.state === 'ok' && lastOk.get(it.p.nationalId) !== i) { it.state = 'skip'; it.label = 'مكرر (يُعتمد آخر صف صالح)'; } });

            renderPreview();
            showMsg('', '');
            importBtn.disabled = !previewItems.some(it => it.state === 'ok');
        } catch (error) {
            console.error('تعذّر بناء المعاينة:', error);
            card.style.display = 'none';
            showMsg('تعذّر بناء المعاينة: ' + error.message, 'err');
        }
    }

    function renderPreview() {
        const card = $('cioPreviewCard'), body = $('cioPreviewBody'), summary = $('cioPreviewSummary');
        card.style.display = 'block';
        const count = (s) => previewItems.filter(i => i.state === s).length;
        summary.innerHTML = '';
        [
            { text: `إجمالي الصفوف: ${previewItems.length}`, cls: '' },
            { text: `ستُحدَّث: ${count('ok')}`, cls: 'ok' },
            { text: `متجاهَلة: ${count('skip')}`, cls: 'warn' },
            { text: `بها خطأ: ${count('bad')}`, cls: 'bad' }
        ].forEach(c => {
            const chip = document.createElement('span');
            chip.className = 'salaries-chip ' + c.cls;
            chip.textContent = c.text;
            summary.appendChild(chip);
        });

        body.innerHTML = '';
        previewItems.forEach(it => {
            const e = it.eff;
            const methodName = e && e.typeId != null ? ((activeCollectionTypesCache || []).find(t => String(t.id) === String(e.typeId)) || {}).name || '—' : '—';
            const cells = [
                it.displayName || '—',
                it.p.nationalId,
                e ? money(e.received) : '—',
                e && e.paidYmd ? ymdToDmy(e.paidYmd) : '—',
                methodName,
                e ? (e.status === 'paid' ? 'مدفوع' : 'غير مدفوع') : '—',
                it.label
            ];
            const tr = document.createElement('tr');
            cells.forEach((text, idx) => {
                const td = document.createElement('td');
                td.textContent = text; // textContent: لا يُفسَّر محتوى الملف كـ HTML أبداً
                if (idx >= 2) td.style.textAlign = 'center';
                if (idx === 6) td.className = it.state === 'ok' ? 'sal-status-ok' : (it.state === 'bad' ? 'sal-status-bad' : 'sal-status-warn');
                tr.appendChild(td);
            });
            body.appendChild(tr);
        });
    }

    // ---------------------------------------------------------------------
    // الحفظ
    // ---------------------------------------------------------------------
    async function runImport() {
        const month = $('cioMonth').value;
        const toSave = previewItems.filter(it => it.state === 'ok');
        if (toSave.length === 0 || !month) return;
        const importBtn = $('cioImportBtn');
        importBtn.disabled = true;
        showMsg('جاري حفظ التحصيل...', 'info');
        try {
            const payload = toSave.map(it => {
                const e = it.eff;
                return {
                    employee_link_id: parseInt(it.row.linkId, 10),
                    collection_month: `${month}-01`,
                    amount: e.due,
                    received_amount: e.received,
                    status: e.status,
                    // نفس منطق نافذة "تعديل بيانات التحصيل": تاريخ صريح، وإلا الآن إن وُجد مبلغ مستلم
                    paid_at: e.paidYmd ? new Date(e.paidYmd + 'T12:00:00').toISOString() : (e.received > 0 ? new Date().toISOString() : null),
                    collection_type_id: e.typeId != null ? parseInt(e.typeId, 10) : null,
                    notes: e.notes || null
                };
            });
            const CHUNK = 500;
            for (let i = 0; i < payload.length; i += CHUNK) {
                const { error } = await dbClient.from('employee_collections')
                    .upsert(payload.slice(i, i + CHUNK), { onConflict: 'employee_link_id,collection_month' });
                if (error) throw new Error(error.message);
            }
            // الحفظ نجح هنا؛ تعذّر تحديث الجدول بعده لا يعني فشل الحفظ
            let refreshFailed = false;
            try { await fetchAndRenderCollections(); } catch (refreshError) { refreshFailed = true; console.error('تعذّر تحديث الجدول بعد الاستيراد:', refreshError); }
            $('cioFile').value = '';
            parsedRows = []; previewItems = [];
            $('cioPreviewCard').style.display = 'none';
            showMsg(`تم تحديث تحصيل ${payload.length} موظف للشهر ${month}.` + (refreshFailed ? ' (أعد تحميل الصفحة لرؤية التغييرات.)' : ''), 'ok');
        } catch (error) {
            console.error('تعذّر استيراد التحصيل:', error);
            showMsg('تعذّر الحفظ: ' + error.message, 'err');
            importBtn.disabled = false;
        }
    }

    document.addEventListener('DOMContentLoaded', () => {
        const openBtn = $('btnOpenCollectionsIo');
        if (!openBtn) return;
        openBtn.addEventListener('click', openModal);
        $('cioCloseBtn').addEventListener('click', closeModal);
        $('cioModal').addEventListener('mousedown', (e) => { if (e.target === $('cioModal')) closeModal(); });
        $('cioExportBtn').addEventListener('click', exportTemplate);
        $('cioFile').addEventListener('change', handleFileChosen);
        $('cioMonth').addEventListener('change', () => { refreshButtons(); rebuildPreview(); });
        $('cioImportBtn').addEventListener('click', runImport);
    });
})();
