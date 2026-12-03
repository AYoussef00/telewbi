// =========================================================================
// منتقي شركات متعدد (Multi-select): بحث + "تحديد الكل" + شرائح قابلة للتحديد.
// يُستخدم بشاشتي "إضافة مهام متعددة" و"إضافة سجلات حضور متعددة" لاختيار أكثر من
// شركة دفعة واحدة بدل اختيار كل شركة على حدة.
//
// الاستخدام:
//   const picker = CompanyMultiPicker.create({
//       containerId: 'companyMultiPicker',
//       onChange: (selectedIds /* string[] */) => { ... }
//   });
//   picker.setCompanies([{ value: '1', label: 'شركة أ' }, ...]);
//   picker.getSelectedIds();      // string[]
//   picker.getLabel('1');         // اسم الشركة
//   picker.setSelected(['1']);    // تحديد برمجي (لا يُطلق onChange)
// كل النصوص تُبنى بـ textContent (بلا innerHTML) فلا حاجة لتهريب إضافي.
// =========================================================================
(function (global) {
    function create({ containerId, onChange, placeholder }) {
        const container = document.getElementById(containerId);
        if (!container) return null;

        let companies = [];
        const selected = new Set();

        container.classList.add('cmp-root');
        container.innerHTML = '';

        const toolbar = document.createElement('div');
        toolbar.className = 'cmp-toolbar';

        const search = document.createElement('input');
        search.type = 'text';
        search.className = 'cmp-search';
        search.placeholder = placeholder || 'ابحث عن شركة لتصفية القائمة...';
        search.autocomplete = 'off';
        search.disabled = true;

        const selectAllLabel = document.createElement('label');
        selectAllLabel.className = 'cmp-select-all';
        const selectAll = document.createElement('input');
        selectAll.type = 'checkbox';
        selectAll.disabled = true;
        const selectAllText = document.createElement('span');
        selectAllText.textContent = 'تحديد الكل';
        selectAllLabel.append(selectAll, selectAllText);

        toolbar.append(search, selectAllLabel);

        const list = document.createElement('div');
        list.className = 'cmp-list';

        const countNote = document.createElement('div');
        countNote.className = 'cmp-count';

        container.append(toolbar, list, countNote);

        function emit() { if (typeof onChange === 'function') onChange(Array.from(selected)); }

        function visibleCompanies() {
            const q = search.value.trim().toLowerCase();
            return q ? companies.filter(c => c.label.toLowerCase().includes(q)) : companies;
        }

        function syncSelectAll() {
            const visible = visibleCompanies();
            const selectedVisible = visible.filter(c => selected.has(c.value)).length;
            selectAll.checked = visible.length > 0 && selectedVisible === visible.length;
            selectAll.indeterminate = selectedVisible > 0 && selectedVisible < visible.length;
            countNote.textContent = companies.length
                ? `الشركات المحددة: ${selected.size} من ${companies.length}`
                : '';
        }

        function render() {
            list.innerHTML = '';
            const visible = visibleCompanies();
            if (companies.length === 0) {
                const p = document.createElement('p');
                p.className = 'cmp-empty';
                p.textContent = 'لا توجد شركات.';
                list.appendChild(p);
            } else if (visible.length === 0) {
                const p = document.createElement('p');
                p.className = 'cmp-empty';
                p.textContent = 'لا توجد شركات مطابقة للبحث.';
                list.appendChild(p);
            }
            visible.forEach(c => {
                const chip = document.createElement('label');
                chip.className = 'cmp-chip' + (selected.has(c.value) ? ' active' : '');
                const cb = document.createElement('input');
                cb.type = 'checkbox';
                cb.value = c.value;
                cb.checked = selected.has(c.value);
                const box = document.createElement('span');
                box.className = 'cmp-box';
                const text = document.createElement('span');
                text.textContent = c.label;
                chip.append(cb, box, text);
                cb.addEventListener('change', () => {
                    if (cb.checked) selected.add(c.value); else selected.delete(c.value);
                    chip.classList.toggle('active', cb.checked);
                    syncSelectAll();
                    emit();
                });
                list.appendChild(chip);
            });
            syncSelectAll();
        }

        search.addEventListener('input', render);

        // "تحديد الكل" يشمل الشركات الظاهرة حالياً فقط (حسب البحث)
        selectAll.addEventListener('change', () => {
            visibleCompanies().forEach(c => {
                if (selectAll.checked) selected.add(c.value); else selected.delete(c.value);
            });
            render();
            emit();
        });

        render();

        return {
            setCompanies(newList) {
                companies = (newList || []).map(c => ({ value: String(c.value), label: String(c.label) }));
                // احذف أي تحديد لشركة لم تعد موجودة
                Array.from(selected).forEach(id => { if (!companies.some(c => c.value === id)) selected.delete(id); });
                search.disabled = companies.length === 0;
                selectAll.disabled = companies.length === 0;
                render();
            },
            getSelectedIds() { return Array.from(selected); },
            getLabel(id) { const c = companies.find(x => x.value === String(id)); return c ? c.label : String(id); },
            setSelected(ids) { selected.clear(); (ids || []).forEach(i => selected.add(String(i))); render(); }
        };
    }

    global.CompanyMultiPicker = { create };
})(window);
