// تنظيم — بادجات التشريف: طباعة مباشرة لقائمة أسماء (كبار الضيوف، ضيوف الشرف، الإعلاميون) دون تسجيل ولا رمز QR.
// كل شيء في المتصفح: لا يُنشأ زوار ولا تسجيلات، ولا يصل شيء إلى أي تكامل. القائمة تبقى في هذا التبويب فقط.
import { h, icon } from '../../core/dom.js';
import { t, pick } from '../../core/i18n.js';
import { api } from '../../core/api.js';
import { toast, empty } from '../../core/ui.js';
import { renderSvg } from '../../../../shared/badge.js';
import { getBranding } from '../../core/theme.js';
import { printSvgs } from '../../core/printing.js';
import { pageHead } from '../main.js';

const KEY = 'tz_honor';
const KINDS = { vip: '#9a3412', honor: '#b8862b', media: '#7c3aed', custom: '#07689b' };
const saved = () => { try { return JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch { return {}; } };

/** سطر لكل شخص: الاسم ثم المسمى ثم الجهة، مفصولة بعمود Excel أو | أو فاصلة. */
export const parseRows = (text) => String(text || '').split(/\r?\n/).map((l) => l.split(/\t|\||،|,/).map((c) => c.trim())).filter((c) => c[0]).map(([name_ar, job_title = '', org_name = '']) => ({ name_ar, job_title, org_name })); // i18n-ok
const withoutQr = (design) => ({ ...design, elements: (design.elements || []).filter((e) => e.type !== 'qr' && e.type !== 'photo') });

export default async function honorBadges({ root }) {
    const st = { kind: 'vip', label: '', color: KINDS.custom, text: '', tpl: null, ...saved() };
    const persist = () => { try { sessionStorage.setItem(KEY, JSON.stringify(st)); } catch { /* التخزين اختياري */ } };
    const preview = h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '16px', justifyContent: 'center' } });
    const count = h('div.small.muted');
    const btn = h('button.btn.primary', { type: 'button', on: { click: print } }, icon('printer'), t('honor.print_all'));
    root.append(pageHead(t('honor.title'), t('honor.subtitle'), [btn], [{ label: t('nav.badges'), href: '/app/badges' }, { label: t('honor.title') }]));

    const list = (await api('badge_templates', { query: { size: 100 } })).rows;
    const templates = await Promise.all(list.map(async (x) => ({ ...x, design: JSON.parse((await api(`badge_templates/${x.id}`)).design || '{}') })));
    const hasQr = (x) => (x.design.elements || []).some((e) => e.type === 'qr');
    if (!templates.some((x) => x.id === st.tpl)) st.tpl = (templates.filter((x) => !hasQr(x)).pop() || templates[0])?.id;

    const labelOf = () => (st.kind === 'custom' ? st.label : t(`honor.k_${st.kind}`));
    const svgs = () => {
        const tpl = templates.find((x) => x.id === st.tpl);
        const base = { category: st.kind, category_color: st.kind === 'custom' ? st.color : KINDS[st.kind], category_label: labelOf(), logo: getBranding().logo };
        return { tpl, out: tpl ? parseRows(st.text).map((r) => renderSvg(withoutQr(tpl.design), tpl.width_mm, tpl.height_mm, { ...base, ...r })) : [] };
    };
    function draw() {
        persist();
        const { tpl, out } = svgs();
        count.textContent = t('honor.count', { n: out.length });
        btn.disabled = !out.length;
        customBox.style.display = st.kind === 'custom' ? '' : 'none';
        preview.replaceChildren(...(out.length ? out.slice(0, 12).map((s) => h('div', { style: { width: '210px', aspectRatio: `${tpl.width_mm}/${tpl.height_mm}`, boxShadow: 'var(--shadow-lg)', borderRadius: '6px', overflow: 'hidden' }, html: s.replace(/width="[\d.]+mm" height="[\d.]+mm"/, 'width="100%" height="100%"') })) : [empty(t('honor.empty'))]));
    }
    async function print() {
        const { tpl, out } = svgs();
        if (!out.length) return;
        if (st.kind === 'custom' && !st.label.trim()) return toast(t('honor.label_required'), 'warn');
        await printSvgs(out, tpl.width_mm, tpl.height_mm);
    }
    const customBox = h('div.form-grid', { style: { marginTop: '12px' } },
        h('div.field', h('label', t('honor.label')), h('input.input', { value: st.label, maxLength: 30, on: { input: (e) => { st.label = e.target.value; draw(); } } })),
        h('div.field', h('label', t('badges.color')), h('input.input', { type: 'color', value: st.color, on: { input: (e) => { st.color = e.target.value; draw(); } } })));
    const kinds = h('div.btn-group', Object.keys(KINDS).map((k) => h('button', { type: 'button', class: st.kind === k ? 'on' : '', on: { click: (e) => { st.kind = k; for (const b of kinds.children) b.classList.toggle('on', b === e.currentTarget); draw(); } } }, t(`honor.k_${k}`))));
    root.append(h('div.grid.g2', { style: { alignItems: 'start' } },
        h('div.card', h('div.card-b', { style: { display: 'grid', gap: '14px' } },
            h('div.hint-box', icon('info'), t('honor.hint')),
            h('div.field', h('label', t('honor.kind')), kinds, customBox),
            h('div.field', h('label', t('f.badge_template_id')), h('select.select', { on: { change: (e) => { st.tpl = Number(e.target.value); draw(); } } }, templates.map((x) => h('option', { value: x.id, selected: x.id === st.tpl }, `${pick(x, 'name') || x.name} — ${x.width_mm}×${x.height_mm} mm`)))),
            h('div.field', h('label', t('honor.names')), h('textarea.textarea', { rows: 12, placeholder: t('honor.names_ph'), on: { input: (e) => { st.text = e.target.value; draw(); } } }, st.text), h('div.hint', t('honor.names_hint'))),
            count)),
        h('div.card', h('div.card-b', preview))));
    draw();
}
