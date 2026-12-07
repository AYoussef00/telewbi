/* =========================================================================
 * site-contact.js — بيانات "تواصل معنا" بالموقع العام (العنوان / الجوال / البريد)
 *
 * المصدر: جدول app_settings، المفتاح site_contact_info، ويُعدَّل من الإعدادات
 * (بطاقة "بيانات التواصل بالموقع" — لمدير عام النظام). القيم الافتراضية أدناه
 * تبقى كما هي بملفات HTML فتظهر فوراً حتى لو تعذّر الاتصال بقاعدة البيانات.
 *
 * العناصر تُحدَّد بالوسم data-contact بقيمة: phone | email | address
 *   data-contact-text : يُستبدل النص الظاهر أيضاً (لا الرابط فقط)
 * ========================================================================= */
(function () {
    'use strict';

    var SETTINGS_KEY = 'site_contact_info';
    var CACHE_KEY = 'siteContactInfoCache';
    var info = null; // آخر قيم معروفة (من الكاش ثم من القاعدة)

    // 🛡️ التحقق هنا نفسه المستخدم بالإعدادات: لا يُسمح إلا برابط http(s) وجوال/بريد بصيغ سليمة
    function safeUrl(u) { return /^https?:\/\/[^\s"'<>]+$/i.test(u || '') ? u : ''; }
    function phoneHref(p) { return 'tel:' + String(p || '').replace(/[^\d+]/g, ''); }
    function safeEmail(e) { return /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(e || '') ? e : ''; }

    function readCache() {
        try { return JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); } catch (e) { return null; }
    }
    function writeCache(v) {
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(v)); } catch (e) { /* التخزين غير متاح: لا مشكلة */ }
    }

    function apply() {
        if (!info) return;
        var lang = document.documentElement.getAttribute('lang') === 'en' ? 'en' : 'ar';
        var phone = String(info.phone || '').trim();
        var email = safeEmail(String(info.email || '').trim());
        var address = String((lang === 'en' ? info.address_en : info.address_ar) || '').trim();
        var mapUrl = safeUrl(String(info.map_url || '').trim());

        document.querySelectorAll('[data-contact="phone"]').forEach(function (el) {
            if (!phone || !/\d/.test(phone)) return;
            el.setAttribute('href', phoneHref(phone));
            if (el.hasAttribute('data-contact-text')) el.textContent = phone;
        });
        document.querySelectorAll('[data-contact="email"]').forEach(function (el) {
            if (!email) return;
            el.setAttribute('href', 'mailto:' + email);
            if (el.hasAttribute('data-contact-text')) el.textContent = email;
        });
        document.querySelectorAll('[data-contact="address"]').forEach(function (el) {
            if (address) el.textContent = address; // نصّ فارغ ⇐ يبقى النص الافتراضي/المترجم
            if (mapUrl) el.setAttribute('href', mapUrl);
        });
    }

    function load() {
        if (typeof dbClient === 'undefined') return Promise.resolve();
        return dbClient.from('app_settings').select('value').eq('key', SETTINGS_KEY).maybeSingle()
            .then(function (res) {
                if (res.error || !res.data || !res.data.value || typeof res.data.value !== 'object') return;
                info = res.data.value;
                writeCache(info);
                apply();
            })
            .catch(function (e) { console.warn('تعذّر تحميل بيانات التواصل:', e && e.message); });
    }

    window.SiteContact = { apply: apply, load: load, KEY: SETTINGS_KEY };

    // القيم المخزّنة من الزيارة السابقة تُطبَّق فوراً لتفادي وميض القيم القديمة، ثم تُحدَّث من القاعدة
    document.addEventListener('DOMContentLoaded', function () {
        info = readCache();
        apply();
        load();
    });
})();
