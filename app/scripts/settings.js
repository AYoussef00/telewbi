// =========================================================================
// 1. الاتصال بقاعدة بيانات سوبابيس
// =========================================================================

const SETTINGS_ROLE_LABELS_AR = {
    super_admin: 'مدير عام النظام',
    admin: 'مسؤول',
    company: 'مسؤول شركة',
    employee: 'موظف'
};

// 🐛 إصلاح: هذه الصفحة تستخدم حاوية ".page-container" (مخفية افتراضياً إلى أن
// يُظهرها permissions.js — انظر الشرح الكامل بتعليق global-layout.css) لكنها
// لم تكن تُحمِّل permissions.js إطلاقاً، فيبقى محتواها مخفياً للأبد (لا تُسجَّل
// حتى شبكة الأمان الاحتياطية بمهلة الـ6 ثوانٍ لغياب الملف نفسه) — بالضبط
// مشكلة "الإعدادات لا تعمل" التي أبلغ عنها المستخدم. الحل: تحميل permissions.js
// واستدعاء guardPage('dashboard') فور بدء الصفحة (قسم مُستثنى دائماً من نظام
// التقييد، فيسمح فوراً لأي مستخدم مسجّل دخول ويُظهر المحتوى بلا انتظار).
document.addEventListener('DOMContentLoaded', async () => {
    const allowed = await Permissions.guardPage('dashboard');
    if (!allowed) return;

    await loadAccountSummary();
    setupLanguageSegmentedControl();

    // 🏢 مستندات المنشأة: لمدير عام النظام فقط (الإخفاء هنا للواجهة؛ والحماية الفعلية
    // بسياسة RLS على جدول facility_documents — انظر facility_documents_setup.sql)
    if (Permissions.isSuperAdmin()) {
        document.getElementById('facilityDocsCard').style.display = '';
        await loadFacilityDocuments();

        // 📞 بيانات التواصل بالموقع العام (العنوان/الجوال/البريد)
        document.getElementById('siteContactCard').style.display = '';
        await initSiteContactCard();
    }
});

// =========================================================================
// 📞 بيانات "تواصل معنا" بالموقع العام — تُحفظ بـ app_settings (المفتاح site_contact_info)
//    وتُعرض بالصفحة الرئيسية وصفحتي الخصوصية والشروط (site-contact.js).
//    الكتابة محمية بسياسة RLS (super_admin/admin)؛ هذه الواجهة لمدير عام النظام فقط.
// =========================================================================
const SITE_CONTACT_KEY = 'site_contact_info';

function showSiteContactMsg(text, type) {
    const box = document.getElementById('siteContactMsg');
    box.textContent = text;
    box.className = 'facility-docs-msg show ' + type;
}

function validateSiteContact(v) {
    const errors = {};
    if (!v.phone) errors.scPhone = 'رقم الجوال مطلوب.';
    else if (!/^\+?[\d\s()-]{7,20}$/.test(v.phone) || v.phone.replace(/\D/g, '').length < 7) errors.scPhone = 'رقم جوال غير صالح (أرقام ومسافات و + فقط).';
    if (!v.email) errors.scEmail = 'البريد الإلكتروني مطلوب.';
    else if (!/^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(v.email)) errors.scEmail = 'بريد إلكتروني غير صالح.';
    if (!v.address_ar) errors.scAddressAr = 'العنوان بالعربية مطلوب.';
    if (v.map_url && !/^https?:\/\/[^\s"'<>]+$/i.test(v.map_url)) errors.scMapUrl = 'يجب أن يبدأ الرابط بـ https://';
    return errors;
}

function renderSiteContactErrors(errors) {
    ['scPhone', 'scEmail', 'scAddressAr', 'scAddressEn', 'scMapUrl'].forEach(id => {
        const field = document.getElementById(id).closest('.site-contact-field');
        field.classList.toggle('invalid', !!errors[id]);
        let err = field.querySelector('.site-contact-error');
        if (errors[id]) {
            if (!err) { err = document.createElement('span'); err.className = 'site-contact-error'; field.appendChild(err); }
            err.textContent = errors[id];
        } else if (err) {
            err.remove();
        }
    });
}

async function initSiteContactCard() {
    const form = document.getElementById('siteContactForm');
    const btn = document.getElementById('btnSaveSiteContact');

    try {
        const { data, error } = await dbClient.from('app_settings').select('value').eq('key', SITE_CONTACT_KEY).maybeSingle();
        if (error) throw new Error(error.message);
        const v = (data && data.value) || {};
        document.getElementById('scPhone').value = v.phone || '';
        document.getElementById('scEmail').value = v.email || '';
        document.getElementById('scAddressAr').value = v.address_ar || '';
        document.getElementById('scAddressEn').value = v.address_en || '';
        document.getElementById('scMapUrl').value = v.map_url || '';
        if (!data) showSiteContactMsg('لا توجد بيانات محفوظة بعد — ستظهر القيم الافتراضية بالموقع إلى أن تحفظ. (إن فشل الحفظ نفّذ سكربت site_contact_settings.sql)', 'error');
    } catch (e) {
        console.error('تعذّر تحميل بيانات التواصل:', e.message);
        showSiteContactMsg('تعذّر تحميل بيانات التواصل: ' + e.message, 'error');
    }

    form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const value = {
            phone: document.getElementById('scPhone').value.trim(),
            email: document.getElementById('scEmail').value.trim(),
            address_ar: document.getElementById('scAddressAr').value.trim(),
            address_en: document.getElementById('scAddressEn').value.trim(),
            map_url: document.getElementById('scMapUrl').value.trim()
        };
        const errors = validateSiteContact(value);
        renderSiteContactErrors(errors);
        if (Object.keys(errors).length) { showSiteContactMsg('تحقق من الحقول المُعلَّمة ثم أعد المحاولة.', 'error'); return; }

        btn.disabled = true;
        try {
            const { data: { session } } = await dbClient.auth.getSession();
            const { error } = await dbClient.from('app_settings').upsert({
                key: SITE_CONTACT_KEY,
                value,
                updated_at: new Date().toISOString(),
                updated_by: session ? session.user.id : null
            }, { onConflict: 'key' });
            if (error) throw new Error(error.message);
            showSiteContactMsg('تم حفظ بيانات التواصل — ستظهر بالموقع العام فوراً (قد يحتاج الزوار لتحديث الصفحة).', 'success');
        } catch (e) {
            console.error('فشل حفظ بيانات التواصل:', e.message);
            showSiteContactMsg('فشل الحفظ: ' + e.message, 'error');
        } finally {
            btn.disabled = false;
        }
    });
}

// 📥 جلب ملخص بيانات الحساب الحالي (اسم/بريد/دور) للعرض القرائي فقط
async function loadAccountSummary() {
    try {
        const { data: { session } } = await dbClient.auth.getSession();
        // 🛡️ حالة "لا توجد جلسة" أصبحت مُغطّاة مركزياً الآن عبر permissions.js
        // (نفس الفحص الذي مرّ به Permissions.guardPage أعلاه بالفعل، ويُحوِّل
        // تلقائياً لصفحة index.html) — نكتفي هنا بإيقاف هادئ بلا تحويل مستقل
        // قد يتسابق مع ذلك التحويل المركزي.
        if (!session) return;

        const { data: profileRow } = await dbClient
            .from('users')
            .select('name, email, role')
            .eq('id', session.user.id)
            .maybeSingle();

        const name = (profileRow && profileRow.name) || session.user.email;
        const email = (profileRow && profileRow.email) || session.user.email;
        const role = profileRow && profileRow.role;

        document.getElementById('settingsAccountName').textContent = name;
        document.getElementById('settingsAccountEmail').textContent = email;
        document.getElementById('settingsAccountRole').textContent = SETTINGS_ROLE_LABELS_AR[role] || 'غير محدد';

    } catch (error) {
        console.error('تعذّر تحميل ملخص بيانات الحساب:', error.message);
    }
}

// =========================================================================
// 2. مفتاح اللغة المقسّم (Segmented Control) — يعتمد على محرك الترجمة
//    الموجود أصلاً بـ app-core.js (المتغيّرات currentLanguage/loadTranslations
//    عامة النطاق لأن كلا الملفين يُحمّلان كسكربتات classic عادية)
// =========================================================================
function setupLanguageSegmentedControl() {
    const btnAr = document.getElementById('btnLangAr');
    const btnEn = document.getElementById('btnLangEn');

    function refreshActiveState() {
        const lang = localStorage.getItem('appLang') || 'ar';
        btnAr.classList.toggle('active', lang === 'ar');
        btnEn.classList.toggle('active', lang === 'en');
    }

    btnAr.addEventListener('click', () => {
        currentLanguage = 'ar';
        loadTranslations();
        refreshActiveState();
    });

    btnEn.addEventListener('click', () => {
        currentLanguage = 'en';
        loadTranslations();
        refreshActiveState();
    });

    refreshActiveState();
}

// =========================================================================
// 3. 🏢 مستندات المنشأة (مدير عام النظام فقط): رفع / استبدال / عرض / حذف
//    — ثلاثة مستندات ثابتة، مستند واحد لكل نوع، تُخزَّن الملفات بنفس Bucket
//    مستندات الشركات (company-documents) داخل مجلد facility/، ومراجعها بجدول
//    facility_documents (doc_type مفتاح أساسي ⇐ الرفع الجديد يستبدل القديم).
// =========================================================================
const FACILITY_DOCS_BUCKET = 'company-documents';
const FACILITY_DOC_TYPES = [
    { type: 'cr_certificate', label: 'شهادة السجل التجاري' },
    { type: 'vat_certificate', label: 'شهادة التسجيل في ضريبة القيمة المضافة' },
    { type: 'national_address', label: 'العنوان الوطني' }
];
const FACILITY_DOC_MAX_BYTES = 10 * 1024 * 1024;
const FACILITY_DOC_ALLOWED_EXT = ['pdf', 'png', 'jpg', 'jpeg', 'webp'];

let facilityDocsByType = new Map();

function showFacilityDocsMsg(text, kind) {
    const el = document.getElementById('facilityDocsMsg');
    if (!el) return;
    el.textContent = text || '';
    el.className = 'facility-docs-msg' + (text ? ` show ${kind || 'info'}` : '');
}

async function loadFacilityDocuments() {
    try {
        const { data, error } = await dbClient.from('facility_documents').select('*');
        if (error) throw new Error(error.message);
        facilityDocsByType = new Map((data || []).map(r => [r.doc_type, r]));
        renderFacilityDocuments();
    } catch (error) {
        console.error('تعذّر تحميل مستندات المنشأة:', error.message);
        const list = document.getElementById('facilityDocsList');
        if (list) list.textContent = '';
        showFacilityDocsMsg('تعذّر تحميل المستندات: ' + error.message + ' — تأكد من تنفيذ سكربت facility_documents_setup.sql في Supabase.', 'err');
    }
}

function formatFacilityDocDate(value) {
    if (!value) return '';
    const d = new Date(value);
    if (isNaN(d.getTime())) return '';
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
}

function renderFacilityDocuments() {
    const list = document.getElementById('facilityDocsList');
    list.textContent = '';

    FACILITY_DOC_TYPES.forEach(({ type, label }) => {
        const doc = facilityDocsByType.get(type);

        const row = document.createElement('div');
        row.className = 'facility-doc-row';

        const info = document.createElement('div');
        info.className = 'facility-doc-info';
        const title = document.createElement('div');
        title.className = 'facility-doc-title';
        title.textContent = label;
        const meta = document.createElement('div');
        meta.className = 'facility-doc-meta' + (doc ? ' has-file' : '');
        // textContent: اسم الملف قادم من المستخدم ولا يُفسَّر كـ HTML أبداً
        meta.textContent = doc
            ? `${doc.file_name || 'ملف مرفوع'}${doc.uploaded_at ? ' — ' + formatFacilityDocDate(doc.uploaded_at) : ''}`
            : 'لم يُرفع بعد';
        info.appendChild(title);
        info.appendChild(meta);

        const actions = document.createElement('div');
        actions.className = 'facility-doc-actions';

        if (doc && /^https?:\/\//i.test(doc.file_url || '')) {
            const viewLink = document.createElement('a');
            viewLink.className = 'facility-doc-btn view';
            viewLink.href = '#';
            viewLink.setAttribute('data-doc-url', doc.file_url);  // يُفتح برابط موقّع (انظر storage-docs.js)
            viewLink.textContent = 'عرض';
            actions.appendChild(viewLink);
        }

        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = '.pdf,.png,.jpg,.jpeg,.webp';
        fileInput.style.display = 'none';
        fileInput.addEventListener('change', () => {
            const file = fileInput.files && fileInput.files[0];
            fileInput.value = '';
            if (file) uploadFacilityDocument(type, label, file);
        });
        const uploadBtn = document.createElement('button');
        uploadBtn.type = 'button';
        uploadBtn.className = 'facility-doc-btn upload';
        uploadBtn.textContent = doc ? 'استبدال' : 'رفع';
        uploadBtn.addEventListener('click', () => fileInput.click());
        actions.appendChild(uploadBtn);
        actions.appendChild(fileInput);

        if (doc) {
            const delBtn = document.createElement('button');
            delBtn.type = 'button';
            delBtn.className = 'facility-doc-btn delete';
            delBtn.textContent = 'حذف';
            delBtn.addEventListener('click', () => deleteFacilityDocument(type, label));
            actions.appendChild(delBtn);
        }

        row.appendChild(info);
        row.appendChild(actions);
        list.appendChild(row);
    });
}

// يحذف ملفاً من الـ Bucket بلا إيقاف العملية لو فشل (قد لا توجد سياسة حذف للتخزين)
async function removeFacilityStorageObject(filePath) {
    if (!filePath) return;
    try {
        const { error } = await dbClient.storage.from(FACILITY_DOCS_BUCKET).remove([filePath]);
        if (error) console.warn('تعذّر حذف الملف من مساحة التخزين:', error.message);
    } catch (e) {
        console.warn('تعذّر حذف الملف من مساحة التخزين:', e.message);
    }
}

async function uploadFacilityDocument(type, label, file) {
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    if (!FACILITY_DOC_ALLOWED_EXT.includes(ext)) {
        showFacilityDocsMsg('صيغة الملف غير مدعومة. المسموح: PDF أو صورة (png / jpg / webp).', 'err');
        return;
    }
    if (file.size > FACILITY_DOC_MAX_BYTES) {
        showFacilityDocsMsg('حجم الملف أكبر من 10 ميجابايت.', 'err');
        return;
    }

    showFacilityDocsMsg(`جاري رفع «${label}»...`, 'info');
    const previous = facilityDocsByType.get(type);
    try {
        const { data: { session } } = await dbClient.auth.getSession();
        const safeName = file.name.replace(/[^a-zA-Z0-9.\-_]/g, '_');
        const filePath = `facility/${type}/${crypto.randomUUID()}-${safeName}`;

        const { error: uploadError } = await dbClient.storage
            .from(FACILITY_DOCS_BUCKET)
            .upload(filePath, file, { cacheControl: '3600', upsert: false });
        if (uploadError) throw new Error(uploadError.message || 'تعذّر الوصول لمساحة التخزين');

        const { data: publicUrlData } = dbClient.storage.from(FACILITY_DOCS_BUCKET).getPublicUrl(filePath);
        const fileUrl = publicUrlData && publicUrlData.publicUrl;
        if (!fileUrl) throw new Error('تعذّر الحصول على رابط الملف');

        const { error: saveError } = await dbClient.from('facility_documents').upsert({
            doc_type: type,
            file_url: fileUrl,
            file_path: filePath,
            file_name: file.name,
            uploaded_by: session ? session.user.id : null,
            uploaded_at: new Date().toISOString()
        }, { onConflict: 'doc_type' });
        if (saveError) {
            await removeFacilityStorageObject(filePath); // لا نترك ملفاً يتيماً
            throw new Error(saveError.message);
        }

        // بعد نجاح الحفظ فقط: نحذف الملف القديم (إن وُجد) من التخزين
        if (previous && previous.file_path && previous.file_path !== filePath) {
            await removeFacilityStorageObject(previous.file_path);
        }

        await loadFacilityDocuments();
        showFacilityDocsMsg(`تم ${previous ? 'استبدال' : 'رفع'} «${label}» بنجاح.`, 'ok');
    } catch (error) {
        console.error('تعذّر رفع مستند المنشأة:', error.message);
        showFacilityDocsMsg('تعذّر رفع الملف: ' + error.message, 'err');
    }
}

async function deleteFacilityDocument(type, label) {
    const doc = facilityDocsByType.get(type);
    if (!doc) return;
    if (!window.confirm(`حذف «${label}» نهائياً؟ لا يمكن التراجع عن هذا الإجراء.`)) return;

    try {
        const { error } = await dbClient.from('facility_documents').delete().eq('doc_type', type);
        if (error) throw new Error(error.message);
        await removeFacilityStorageObject(doc.file_path);
        await loadFacilityDocuments();
        showFacilityDocsMsg(`تم حذف «${label}».`, 'ok');
    } catch (error) {
        console.error('تعذّر حذف مستند المنشأة:', error.message);
        showFacilityDocsMsg('تعذّر الحذف: ' + error.message, 'err');
    }
}
