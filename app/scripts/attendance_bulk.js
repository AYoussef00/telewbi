// =========================================================================
// 1. الاتصال بقاعدة بيانات سوبابيس
// =========================================================================

let companiesOptionsCache = [];

// =========================================================================
// 🛡️ حماية فعلية (وليست مجرد إخفاء زر) بمعزل عن نظام صلاحيات menus:
// مسؤول الشركة لا يجب أن يستخدم "إضافة سجلات متعددة" حتى لو وصل لهذا
// الرابط مباشرة عبر العنوان — وليس فقط عبر زر attendance.html المُخفى عنه.
// هذا الملف لا يملك أصلاً أي بنية currentUserScope (لا يحتاجها لباقي
// وظائفه)، لذا هذه دالة صغيرة مستقلة تجلب الدور فقط وتُستخدم مرة واحدة
// عند تحميل الصفحة.
// =========================================================================
async function blockCompanyRoleFromAttendanceBulkPage() {
    try {
        const { data: { session } } = await dbClient.auth.getSession();
        if (!session) return false;
        const { data: profileRow } = await dbClient.from('users').select('role').eq('id', session.user.id).maybeSingle();
        if (profileRow?.role === 'company') {
            renderPermissionsUnauthorizedView();
            return true;
        }
        return false;
    } catch (error) {
        console.error('تعذّر التحقق من دور المستخدم الحالي (إضافة سجلات متعددة):', error.message);
        return false;
    }
}

// 📅 تاريخ اليوم بصيغة YYYY-MM-DD حسب توقيت جهاز المستخدم — يُستخدم لتقييد جلب
// موظفي الشركة على الروابط النشطة فقط (بلا تاريخ انتهاء، أو لم يأتِ تاريخ
// انتهائها بعد). ⚠️ ضروري بعد أن أصبح "إنهاء ربط موظف" يُسجِّل تاريخ انتهاء بدل
// حذف السجل فعلياً: بدون هذا الفلتر قد يُولَّد سجلات حضور تلقائية لموظف انتهى
// ربطه بالفعل بهذه الشركة.
function getTodayDateStringForLinks() {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
}

// 🚫 قراءة أيام الإجازة الأسبوعية المختارة حالياً من مجموعة أزرار الاختيار
function getSelectedOffDays() {
    return Array.from(document.querySelectorAll('#offDaysGroup input[type="checkbox"]:checked'))
        .map(cb => parseInt(cb.value, 10));
}

// ربط تبديل شكل "الشريحة" (Chip) البصري عند تحديد/إلغاء كل يوم إجازة
function wireOffDaysToggleChips() {
    document.querySelectorAll('#offDaysGroup .weekday-chip').forEach(chip => {
        const checkbox = chip.querySelector('input[type="checkbox"]');
        if (!checkbox) return;
        const syncActiveClass = () => chip.classList.toggle('active', checkbox.checked);
        syncActiveClass();
        checkbox.addEventListener('change', syncActiveClass);
    });
}

// =========================================================================
// 2. منتقي الشركات المتعدد — يمكن تحديد أكثر من شركة (أو "تحديد الكل") بدل شركة واحدة
//    (المكوّن المشترك: app/shared/company-multi-picker.js)
// =========================================================================
let companyPicker = null;
let employeePicker = null;
let employeesLoadSeq = 0; // لتجاهل ردود الطلبات القديمة عند تبديل الشركات بسرعة

// تحميل موظفي الشركات المحددة (الروابط النشطة فقط) بقائمة الاختيار — كلهم محدَّدون افتراضياً
async function handleCompaniesChanged(companyIds) {
    if (!employeePicker) return;
    const seq = ++employeesLoadSeq;
    if (!companyIds || companyIds.length === 0) { employeePicker.setCompanies([]); return; }

    try {
        const { data, error } = await dbClient
            .from('employee_links')
            .select('employee_id, company_id, employees(id, name)')
            .in('company_id', companyIds.map(Number))
            .or(`link_end_date.is.null,link_end_date.gte.${getTodayDateStringForLinks()}`);
        if (error) throw new Error(error.message);
        if (seq !== employeesLoadSeq) return;

        // الموظف المرتبط بأكثر من شركة محددة يظهر مرة واحدة (مع أسماء شركاته عند تعدد الشركات)
        const byEmployee = new Map();
        (data || []).filter(r => r.employees).forEach(r => {
            const entry = byEmployee.get(r.employees.id) || { name: r.employees.name, companies: [] };
            const cName = companyPicker ? companyPicker.getLabel(r.company_id) : '';
            if (cName && !entry.companies.includes(cName)) entry.companies.push(cName);
            byEmployee.set(r.employees.id, entry);
        });
        const multi = companyIds.length > 1;
        const options = Array.from(byEmployee, ([id, e]) => ({
            value: String(id),
            label: multi && e.companies.length ? `${e.name} — ${e.companies.join('، ')}` : e.name
        })).sort((a, b) => a.label.localeCompare(b.label, 'ar'));
        employeePicker.setCompanies(options);
    } catch (error) {
        if (seq !== employeesLoadSeq) return;
        console.error('تعذّر تحميل موظفي الشركات:', error.message);
        employeePicker.setCompanies([]);
    }
}

async function loadCompaniesForCombobox() {
    employeePicker = CompanyMultiPicker.create({
        containerId: 'employeeMultiPicker',
        countLabel: 'الموظفون المحددون',
        autoSelectNew: true,
        placeholder: 'ابحث باسم موظف لتصفية القائمة...',
        emptyText: 'اختر شركة واحدة على الأقل لعرض موظفيها المرتبطين.'
    });
    companyPicker = CompanyMultiPicker.create({
        containerId: 'companyMultiPicker',
        onChange: (ids) => handleCompaniesChanged(ids)
    });

    try {
        // الشركات النشطة فقط (السجلات القديمة بلا قيمة status تُعتبر نشطة)
        const { data, error } = await dbClient.from('companies').select('id, name').or('status.eq.active,status.is.null').order('name', { ascending: true });
        if (error) throw new Error(error.message);

        companiesOptionsCache = (data || []).map(c => ({ value: String(c.id), label: c.name || '----' }));
        companyPicker.setCompanies(companiesOptionsCache);
    } catch (error) {
        console.error('تعذّر تحميل قائمة الشركات:', error.message);
        const holder = document.getElementById('companyMultiPicker');
        if (holder) holder.insertAdjacentHTML('beforeend', '<p class="cmp-empty">تعذّر تحميل قائمة الشركات.</p>');
    }
}

// =========================================================================
// 3. أدوات مساعدة عامة (تنبيهات، أخطاء الحقول، وقت/تاريخ)
// =========================================================================
function showFormAlert(message, type) {
    const alertBox = document.getElementById('formAlert');
    alertBox.textContent = message;
    alertBox.className = 'form-alert ' + (type === 'success' ? 'alert-success' : 'alert-error');
    alertBox.style.display = 'flex';
    alertBox.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function hideFormAlert() {
    const alertBox = document.getElementById('formAlert');
    alertBox.style.display = 'none';
}
function setFieldError(fieldName, message) {
    const group = document.getElementById('group-' + fieldName);
    const errorEl = document.getElementById('error-' + fieldName);
    if (!group || !errorEl) return;
    if (message) { group.classList.add('has-error'); errorEl.textContent = message; }
    else { group.classList.remove('has-error'); errorEl.textContent = ''; }
}

function timeToMinutes(t) {
    const [h, m] = t.split(':').map(Number);
    return h * 60 + m;
}
function minutesToTimeStr(mins) {
    const clamped = Math.max(0, Math.min(23 * 60 + 59, mins));
    const h = Math.floor(clamped / 60);
    const m = clamped % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
function computeWorkedHours(checkIn, checkOut) {
    if (!checkIn || !checkOut) return null;
    const diff = timeToMinutes(checkOut) - timeToMinutes(checkIn);
    if (diff <= 0) return null;
    return Math.round((diff / 60) * 100) / 100;
}

// 🗓️ بناء created_at من تاريخ السجل ووقت الخروج معاً (بدل الاعتماد على وقت الحفظ
// الفعلي بالخادم)، حتى يعكس created_at تاريخ ووقت خروج الموظف الحقيقيين لكل سجل
// مُولَّد. لو تعذّر — لأي سبب — تحديد وقت خروج لسجل معيّن (مثل سجلات الغياب
// العشوائية التي لا تملك وقت خروج أصلاً)، يُستخدم منتصف الليل من نفس تاريخ
// السجل كبديل احتياطي بدل ترك القيمة بلا معنى.
function buildCreatedAtFromDateAndTime(dateStr, timeStr) {
    if (!dateStr) return undefined;
    const timePart = timeStr || '00:00';
    const localDate = new Date(`${dateStr}T${timePart}:00`);
    if (isNaN(localDate.getTime())) return undefined;
    return localDate.toISOString();
}

// توليد قائمة أيام العمل بين تاريخين (شاملة الطرفين)، باستثناء أيام الإجازة المختارة
function getWorkingDaysInRange(fromDateStr, toDateStr, offDays) {
    const days = [];
    const current = new Date(fromDateStr + 'T00:00:00');
    const end = new Date(toDateStr + 'T00:00:00');

    while (current <= end) {
        if (!offDays.includes(current.getDay())) {
            const y = current.getFullYear();
            const m = String(current.getMonth() + 1).padStart(2, '0');
            const d = String(current.getDate()).padStart(2, '0');
            days.push(`${y}-${m}-${d}`);
        }
        current.setDate(current.getDate() + 1);
    }
    return days;
}

// خلط عشوائي لمصفوفة (Fisher-Yates) — يُستخدم لتوزيع أوقات مختلفة على الموظفين كل يوم،
// وأيضاً لاختيار أيام الغياب العشوائية لكل موظف
function shuffleArray(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

// توزيع n وقت داخل نطاق [fromMin, toMin] بتباعد متساوٍ تقريباً + تشويش بسيط،
// بحيث تكون الأوقات مختلفة قدر الإمكان بين الموظفين بنفس اليوم
function distributeTimesInRange(fromMin, toMin, n) {
    if (n <= 0) return [];
    if (n === 1) {
        const mid = fromMin + Math.round(Math.random() * Math.max(0, toMin - fromMin));
        return [minutesToTimeStr(mid)];
    }

    const range = Math.max(0, toMin - fromMin);
    const step = range / (n - 1);
    const jitterCap = step > 4 ? Math.min(step * 0.4, 10) : 2;

    const slots = [];
    for (let i = 0; i < n; i++) {
        const base = fromMin + step * i;
        const jitter = (Math.random() - 0.5) * jitterCap;
        const t = Math.max(fromMin, Math.min(toMin, Math.round(base + jitter)));
        slots.push(t);
    }
    return slots.map(minutesToTimeStr);
}

// =========================================================================
// 3ب. اختيار أيام الغياب وأيام التأخير لكل موظف عشوائياً حسب العددين اللذين
//     يحدّدهما المستخدم في النموذج. تُختار من أيام العمل المؤهلة للموظف فعلياً
//     (لا تسبق تاريخ ربطه بالشركة، ولا يوجد له سجل فيها مسبقاً)، ولا يتكرر
//     اليوم نفسه بين الغياب والتأخير. إن كان عدد الأيام المؤهلة أقل من المطلوب
//     يُكتفى بالمتاح (ويُنبَّه المستخدم لذلك في رسالة النتيجة). إن كان العددان
//     صفراً فلا غياب ولا تأخير: حضور كامل للفترة.
// =========================================================================
function buildAbsenceAndLatenessByEmployee(employees, workingDays, linkDateByEmployeeId, existingKeys, absentCount, lateCount) {
    const absentDatesByEmployeeId = new Map();
    const lateDatesByEmployeeId = new Map();
    let cappedEmployees = 0;

    employees.forEach(emp => {
        const employeeLinkDate = linkDateByEmployeeId.get(emp.id);
        const eligibleDays = workingDays.filter(d =>
            (!employeeLinkDate || d >= employeeLinkDate) && !existingKeys.has(`${emp.id}|${d}`)
        );

        const shuffled = shuffleArray(eligibleDays);
        const absentTake = Math.min(absentCount, shuffled.length);
        const lateTake = Math.min(lateCount, shuffled.length - absentTake);
        if (absentTake < absentCount || lateTake < lateCount) cappedEmployees++;

        absentDatesByEmployeeId.set(emp.id, new Set(shuffled.slice(0, absentTake)));
        lateDatesByEmployeeId.set(emp.id, new Set(shuffled.slice(absentTake, absentTake + lateTake)));
    });

    return { absentDatesByEmployeeId, lateDatesByEmployeeId, cappedEmployees };
}

// وقت دخول متأخر: بعد نهاية نطاق الدخول الطبيعي بـ 15–60 دقيقة، وبشرط أن يسبق وقت الخروج
function pickLateCheckInTime(checkInToMin, checkOutTimeStr) {
    const checkOutMin = timeToMinutes(checkOutTimeStr);
    let lateMin = checkInToMin + 15 + Math.floor(Math.random() * 46);
    if (lateMin >= checkOutMin) lateMin = Math.max(checkInToMin + 1, checkOutMin - 30);
    return minutesToTimeStr(lateMin);
}

// =========================================================================
// 4. ربط الأحداث والتوليد + الحفظ الجماعي
//    🔒 التحكم بالوصول للصفحة أصبح الآن عبر محرك الصلاحيات الموحّد
//    (permissions.js — Permissions.guardPage / data-perm)، بدل عدم وجود أي
//    تحقق مستقل بهذا الملف سابقاً (كان زر تشغيل هذه الشاشة، "إضافة سجلات
//    متعددة" بصفحة attendance.html، هو ما كان يُخفى عبر الفحص القديم الخاص
//    بمفتاح "action:attendance_bulk_add" — انظر attendance.js). زر "متابعة"
//    بهذه الصفحة يحمل الآن data-perm="add:attendance" (بملف
//    attendance_bulk.html) بدل أي فحص بمصفوفة menus.
// =========================================================================
document.addEventListener('DOMContentLoaded', async function() {
    const allowed = await Permissions.guardPage('attendance');
    if (!allowed) return;

    if (await blockCompanyRoleFromAttendanceBulkPage()) return;

    loadCompaniesForCombobox();
    wireOffDaysToggleChips();

    const today = new Date();
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    document.getElementById('bulkFromDate').value = todayStr;
    document.getElementById('bulkToDate').value = todayStr;

    document.getElementById('btnCancel').addEventListener('click', function() {
        if (confirm('هل أنت متأكد من إلغاء العملية؟ لن يتم حفظ أي بيانات.')) {
            window.location.href = Routes.url('attendance');
        }
    });

    const form = document.getElementById('bulkAttendanceForm');
    form.addEventListener('submit', async function(event) {
        event.preventDefault();
        hideFormAlert();

        const companyIds = companyPicker ? companyPicker.getSelectedIds() : [];
        const fromDate = document.getElementById('bulkFromDate').value;
        const toDate = document.getElementById('bulkToDate').value;
        const checkInFrom = document.getElementById('bulkCheckInFrom').value;
        const checkInTo = document.getElementById('bulkCheckInTo').value;
        const checkOutFrom = document.getElementById('bulkCheckOutFrom').value;
        const checkOutTo = document.getElementById('bulkCheckOutTo').value;
        const status = document.getElementById('bulkStatus').value;
        const offDays = getSelectedOffDays();
        const absentRaw = document.getElementById('bulkAbsentDays').value.trim();
        const lateRaw = document.getElementById('bulkLateDays').value.trim();
        const absentCount = absentRaw === '' ? 0 : Number(absentRaw);
        const lateCount = lateRaw === '' ? 0 : Number(lateRaw);

        // --- تحقق أساسي من الحقول ---
        ['company_id', 'employees', 'from_date', 'to_date', 'off_days', 'checkin_from', 'checkin_to', 'checkout_from', 'checkout_to', 'absent_days', 'late_days'].forEach(f => setFieldError(f, null));
        let hasError = false;

        if (companyIds.length === 0) { setFieldError('company_id', 'الرجاء اختيار شركة واحدة على الأقل.'); hasError = true; }
        else if (employeePicker && employeePicker.getSelectedIds().length === 0) { setFieldError('employees', 'الرجاء اختيار موظف واحد على الأقل.'); hasError = true; }
        if (!fromDate) { setFieldError('from_date', 'الرجاء تحديد تاريخ البداية.'); hasError = true; }
        if (!toDate) { setFieldError('to_date', 'الرجاء تحديد تاريخ النهاية.'); hasError = true; }
        if (fromDate && toDate && fromDate > toDate) { setFieldError('to_date', 'يجب أن يكون تاريخ النهاية بعد تاريخ البداية أو يساويه.'); hasError = true; }
        if (offDays.length >= 7) { setFieldError('off_days', 'لا يمكن اعتبار كل أيام الأسبوع إجازة — الرجاء ترك يوم عمل واحد على الأقل.'); hasError = true; }
        if (checkInFrom && checkInTo && timeToMinutes(checkInFrom) > timeToMinutes(checkInTo)) { setFieldError('checkin_to', 'يجب أن يكون وقت النهاية بعد وقت البداية.'); hasError = true; }
        if (checkOutFrom && checkOutTo && timeToMinutes(checkOutFrom) > timeToMinutes(checkOutTo)) { setFieldError('checkout_to', 'يجب أن يكون وقت النهاية بعد وقت البداية.'); hasError = true; }

        if (!Number.isInteger(absentCount) || absentCount < 0) { setFieldError('absent_days', 'أدخل عدداً صحيحاً صفراً أو أكثر.'); hasError = true; }
        if (!Number.isInteger(lateCount) || lateCount < 0) { setFieldError('late_days', 'أدخل عدداً صحيحاً صفراً أو أكثر.'); hasError = true; }

        if (hasError) {
            showFormAlert('الرجاء تصحيح الحقول المظللة أدناه.', 'error');
            return;
        }

        const submitBtn = form.querySelector('.btn-submit');
        const originalText = submitBtn.textContent;
        submitBtn.disabled = true;
        submitBtn.textContent = 'جاري التحضير...';

        try {
            // 1. جلب موظفي الشركة المحددة عبر جدول الربط employee_links (المصدر الفعلي
            //    لعلاقة الموظف بالشركة). عمود employees.company_id لم يعد يُستخدم منذ
            //    فصل شاشة "إضافة موظف" عن شاشة "ربط الموظفين" — الربط الآن يتم حصرياً
            //    عبر شاشة "ربط الموظفين" التي تُنشئ صفاً بجدول employee_links فقط.
            //    نجلب تاريخ ربط كل موظف بنفس الاستعلام لاستخدامه لاحقاً في الفلترة.
            //
            //    ⚠️ روابط نشطة فقط (بلا تاريخ انتهاء، أو لم يأتِ تاريخ انتهائها بعد):
            //    بعد أن أصبح "إنهاء ربط موظف" يُسجِّل تاريخ انتهاء بدل حذف السجل
            //    فعلياً، تبقى روابط الموظفين المُنهاة محفوظة بجدول employee_links —
            //    بدون هذا الفلتر كانت ستُولَّد سجلات حضور تلقائية لموظفين انتهى
            //    ربطهم بهذه الشركة بالفعل.
            const { data: linkedRows, error: empError } = await dbClient
                .from('employee_links')
                .select('employee_id, link_date, employees(id, name)')
                .in('company_id', companyIds)
                .or(`link_end_date.is.null,link_end_date.gte.${getTodayDateStringForLinks()}`);

            if (empError) throw new Error(empError.message);

            const employeesRaw = (linkedRows || [])
                .filter(row => row.employees)
                .map(row => ({ id: row.employees.id, name: row.employees.name }));

            // 🛡️ إزالة أي تكرار محتمل لنفس الموظف من القائمة (احتياطاً فقط، في حال
            // وجود أكثر من صف ربط نشط لنفس الموظف بنفس الشركة لأي سبب) — بدون هذا
            // الفلتر قد يُعالَج نفس الموظف مرتين في حلقة توليد اليوم نفسه، وهو بالضبط
            // ما نريد تفاديه: عدم إضافة أكثر من سجل حضور/انصراف واحد لنفس الموظف
            // بنفس التاريخ.
            const employeesAll = Array.from(new Map(employeesRaw.map(e => [e.id, e])).values());

            // 👥 الموظفون المحدَّدون فقط بقائمة الاختيار (الافتراضي: كلهم)
            const selectedEmployeeIds = new Set((employeePicker ? employeePicker.getSelectedIds() : []).map(String));
            const employees = employeesAll.filter(e => selectedEmployeeIds.has(String(e.id)));

            if (employees.length === 0) {
                showFormAlert('لا يوجد موظفون مرتبطون بالشركات المحددة بعد. اربط الموظفين بها أولاً من شاشة "ربط الموظفين".', 'error');
                return;
            }

            // 🔗 قد يرتبط الموظف بأكثر من شركة محددة: نأخذ أقدم تاريخ ربط له (أو null = بلا تقييد
            // لو أحد روابطه بلا تاريخ) حتى لا يُستبعد يوم حضور صحيح بسبب رابط أحدث بشركة أخرى.
            const linkDateByEmployeeId = new Map();
            (linkedRows || []).forEach(row => {
                if (!linkDateByEmployeeId.has(row.employee_id)) {
                    linkDateByEmployeeId.set(row.employee_id, row.link_date || null);
                } else {
                    const prev = linkDateByEmployeeId.get(row.employee_id);
                    linkDateByEmployeeId.set(row.employee_id, (prev == null || !row.link_date) ? null : (prev < row.link_date ? prev : row.link_date));
                }
            });

            // 2. حساب أيام العمل ضمن النطاق (باستثناء أيام الإجازة الأسبوعية المختارة)
            const workingDays = getWorkingDaysInRange(fromDate, toDate, offDays);
            if (workingDays.length === 0) {
                showFormAlert('لا توجد أيام عمل ضمن النطاق المحدد بعد استثناء أيام الإجازة الأسبوعية المختارة.', 'error');
                return;
            }

            // 3. جلب السجلات الموجودة مسبقاً لهؤلاء الموظفين بنفس النطاق، لتفادي التكرار
            //    — هذا هو خط الدفاع الأساسي الذي يمنع نهائياً إضافة أكثر من سجل حضور
            //    واحد (حضور + انصراف) لنفس الموظف بنفس التاريخ: أي مفتاح "معرّف
            //    الموظف|التاريخ" موجود بالفعل بقاعدة البيانات يُستبعد تماماً من التوليد،
            //    سواء كان قد أُنشئ يدوياً من شاشة "إضافة سجل حضور" أو من تشغيل سابق
            //    لهذه الشاشة بنفس النطاق الزمني.
            const employeeIds = employees.map(e => e.id);
            const { data: existingRows, error: existingError } = await dbClient
                .from('attendance')
                .select('employee_id, date')
                .in('employee_id', employeeIds)
                .gte('date', fromDate)
                .lte('date', toDate);

            if (existingError) throw new Error(existingError.message);

            const existingKeys = new Set((existingRows || []).map(r => `${r.employee_id}|${r.date}`));

            // 3ب. اختيار أيام الغياب وأيام التأخير لكل موظف حسب العددين المحدّدين
            //     (صفر = حضور كامل للفترة بلا غياب ولا تأخير)
            if (absentCount + lateCount > workingDays.length) {
                setFieldError('absent_days', `مجموع أيام الغياب والتأخير (${absentCount + lateCount}) أكبر من عدد أيام العمل بالفترة (${workingDays.length}).`);
                showFormAlert('الرجاء تصحيح الحقول المظللة أدناه.', 'error');
                return;
            }
            const { absentDatesByEmployeeId, lateDatesByEmployeeId, cappedEmployees } =
                buildAbsenceAndLatenessByEmployee(employees, workingDays, linkDateByEmployeeId, existingKeys, absentCount, lateCount);

            // 4. تأكيد المستخدم قبل التوليد الفعلي
            const totalPossible = employees.length * workingDays.length;
            const confirmMsg = `سيتم إنشاء سجلات حضور لـ ${employees.length} موظف من ${companyIds.length} شركة عبر ${workingDays.length} يوم عمل (الحد الأقصى ${totalPossible} سجل، مع تجاهل أي سجل موجود مسبقاً لنفس الموظف والتاريخ، وأي تاريخ يسبق تاريخ ربط الموظف بالشركة).${absentCount > 0 || lateCount > 0 ? ` سيُسجَّل لكل موظف ${absentCount} يوم غياب و${lateCount} يوم تأخير موزعة عشوائياً.` : ' ولن يُسجَّل أي غياب أو تأخير (حضور كامل للفترة).'} هل تريد المتابعة؟`;
            if (!confirm(confirmMsg)) {
                submitBtn.disabled = false;
                submitBtn.textContent = originalText;
                return;
            }

            submitBtn.textContent = 'جاري التوليد والحفظ...';

            // 5. توليد السجلات: لكل يوم عمل، نخلط ترتيب الموظفين ونوزّع أوقات دخول/خروج
            //    مختلفة قدر الإمكان ضمن النطاقين المحددين، باستثناء أيام الغياب
            //    العشوائية المختارة مسبقاً لكل موظف (تُسجَّل كـ"غائب" بلا أوقات)
            const checkInFromMin = timeToMinutes(checkInFrom);
            const checkInToMin = timeToMinutes(checkInTo);
            const checkOutFromMin = timeToMinutes(checkOutFrom);
            const checkOutToMin = timeToMinutes(checkOutTo);

            const payloads = [];
            let skippedExisting = 0;
            let skippedBeforeLinkDate = 0;
            let randomAbsentGenerated = 0;
            let lateGenerated = 0;

            workingDays.forEach(date => {
                const shuffledEmployees = shuffleArray(employees);
                const checkInTimes = distributeTimesInRange(checkInFromMin, checkInToMin, shuffledEmployees.length);
                const checkOutTimes = distributeTimesInRange(checkOutFromMin, checkOutToMin, shuffledEmployees.length);

                shuffledEmployees.forEach((emp, idx) => {
                    const key = `${emp.id}|${date}`;
                    if (existingKeys.has(key)) { skippedExisting++; return; }

                    // لا يمكن تسجيل حضور لموظف بتاريخ يسبق تاريخ ربطه بالشركة
                    const employeeLinkDate = linkDateByEmployeeId.get(emp.id);
                    if (employeeLinkDate && date < employeeLinkDate) { skippedBeforeLinkDate++; return; }

                    // 🛡️ نُسجِّل هذا المفتاح فوراً في existingKeys بمجرد تقرير توليد سجل
                    // له، قبل حتى إضافته لمصفوفة payloads — خط دفاع إضافي يضمن استحالة
                    // توليد سجلين لنفس الموظف بنفس التاريخ ضمن نفس عملية التوليد، حتى لو
                    // ظهر هذا الموظف أكثر من مرة لأي سبب غير متوقع.
                    existingKeys.add(key);

                    // هذا اليوم من ضمن أيام الغياب العشوائية المختارة لهذا الموظف تحديداً
                    const isRandomAbsentDay = absentDatesByEmployeeId.get(emp.id)?.has(date);
                    if (isRandomAbsentDay) {
                        payloads.push({
                            employee_id: emp.id,
                            date,
                            check_in: null,
                            check_out: null,
                            hours: null,
                            status: 'غائب',
                            created_at: buildCreatedAtFromDateAndTime(date, null)
                        });
                        randomAbsentGenerated++;
                        return;
                    }

                    const checkOut = checkOutTimes[idx];
                    const isLateDay = !!lateDatesByEmployeeId.get(emp.id)?.has(date);
                    const checkIn = isLateDay ? pickLateCheckInTime(checkInToMin, checkOut) : checkInTimes[idx];
                    if (isLateDay) lateGenerated++;

                    payloads.push({
                        employee_id: emp.id,
                        date,
                        check_in: checkIn,
                        check_out: checkOut,
                        hours: computeWorkedHours(checkIn, checkOut),
                        status: isLateDay ? 'متأخر' : status,
                        // created_at يُحفظ بتاريخ ووقت خروج كل سجل بدل وقت الحفظ الفعلي بالخادم
                        created_at: buildCreatedAtFromDateAndTime(date, checkOut)
                    });
                });
            });

            if (payloads.length === 0) {
                showFormAlert('لم يتم إنشاء أي سجل جديد: كل السجلات الممكنة إما موجودة مسبقاً أو بتاريخ يسبق تاريخ ربط الموظف بالشركة.', 'error');
                return;
            }

            // 6. الحفظ على دفعات (Chunks) بحد أقصى 500 سجل بكل استدعاء تحسّباً لأعداد كبيرة
            const CHUNK_SIZE = 500;
            for (let i = 0; i < payloads.length; i += CHUNK_SIZE) {
                const chunk = payloads.slice(i, i + CHUNK_SIZE);
                const { error: insertError } = await dbClient.from('attendance').insert(chunk);
                if (insertError) throw new Error(insertError.message);
            }

            const skippedNotes = [];
            if (skippedExisting > 0) skippedNotes.push(`${skippedExisting} سجل كان موجوداً مسبقاً`);
            if (skippedBeforeLinkDate > 0) skippedNotes.push(`${skippedBeforeLinkDate} سجل كان بتاريخ يسبق تاريخ ربط الموظف بالشركة`);
            const skippedNote = skippedNotes.length ? ` (تم تجاهل ${skippedNotes.join(' و')})` : '';
            const absentNote = (randomAbsentGenerated > 0 ? ` وشملت ${randomAbsentGenerated} سجل غياب` : '') + (lateGenerated > 0 ? `${randomAbsentGenerated > 0 ? ' و' : ' وشملت '}${lateGenerated} سجل تأخير` : '') + ((randomAbsentGenerated > 0 || lateGenerated > 0) ? '.' : '') + (cappedEmployees > 0 ? ` (لدى ${cappedEmployees} موظف لم تتوفر أيام كافية فاكتُفي بالمتاح).` : '');

            showFormAlert(`تم إنشاء ${payloads.length} سجل حضور بنجاح!${skippedNote}${absentNote} جاري التحويل...`, 'success');
            setTimeout(() => { window.location.href = Routes.url('attendance'); }, 1800);

        } catch (error) {
            console.error('Bulk Attendance Generation Error:', error);
            showFormAlert('فشلت العملية: ' + error.message, 'error');
        } finally {
            submitBtn.disabled = false;
            submitBtn.textContent = originalText;
        }
    });
});