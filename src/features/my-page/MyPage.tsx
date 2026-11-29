'use client';

import Link from 'next/link';
import { DraftsList } from '../editor/DraftsList';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useLocale, useT } from '@/i18n/ui';
import { deleteChart, duplicateChart, listCharts, renameChart, type ChartSummary } from '@/lib/repo/charts';
import { readStored } from '../editor/storage';
import { useAuth } from '../shell/AppShell';
import css from '../ui.module.css';
import my from './my-page.module.css';
import { HistoryList } from './HistoryList';
import { StoriesList } from './StoriesList';
import { AI_ENABLED, STORY_COACH_ENABLED } from '@/lib/ai/plans';
import { ProjectThumbs } from '../shared/ProjectThumbs';
import { SlideViewer } from '../shared/SlideViewer';
import { useConfirm } from '../shared/Confirm';
import { CardTags } from '../shared/Tags';
import { FilterBar } from '../shared/FilterBar';
import { facetItem, facetOptions, facetSearchText, facetSummary, matchesFacets, type FacetSelection } from '../shared/facets';
import { tagSearchText } from '@/lib/tags';
import { track } from '@/lib/ab/track';
import { useDevice } from '@/lib/ab/useDevice';

type Sort = 'updated' | 'created' | 'name';
type Tab = 'charts' | 'sets' | 'stories' | 'drafts' | 'history';
const TABS: readonly Tab[] = (STORY_COACH_ENABLED ? ['charts', 'sets', 'stories', 'drafts', 'history'] : ['charts', 'sets', 'drafts', 'history']).filter((x) => AI_ENABLED || x !== 'history') as Tab[];
const tabFromUrl = (): Tab => {
  if (typeof window === 'undefined') return 'charts';
  const v = new URLSearchParams(window.location.search).get('tab');
  return TABS.includes(v as Tab) ? (v as Tab) : 'charts';
};
/** タブごとの見出しと新規ボタン（docs/decisions.md「マイチャートのタブ」） */
const NEW_HREF: Record<Tab, string> = { charts: '/editor?new=1', sets: '/sets', stories: '/start', drafts: '/editor?new=1', history: '/start' };

/** マイページ：保存したチャートの一覧と管理 */
export default function MyPage() {
  const t = useT();
  const auth = useAuth();
  const [list, setList] = useState<ChartSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [tag, setTag] = useState<string[]>([]);
  const [purposes, setPurposes] = useState<string[]>([]);
  const [charts, setCharts] = useState<string[]>([]);
  const locale = useLocale();
  const [sort, setSort] = useState<Sort>('updated');
  const [view, setViewState] = useState<Tab>('charts');
  const [draftCount, setDraftCount] = useState(0);
  const [storyCount, setStoryCount] = useState<number | null>(null);
  const [historyCount, setHistoryCount] = useState<number | null>(null);
  // タブは URL（?tab=）に持ち、ブラウザの戻る・進むで行き来できるように
  useEffect(() => {
    setViewState(tabFromUrl());
    const onPop = () => setViewState(tabFromUrl());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);
  const setView = (v: Tab) => {
    if (v === view) return;
    setViewState(v);
    const url = new URL(window.location.href);
    if (v === 'charts') url.searchParams.delete('tab'); else url.searchParams.set('tab', v);
    window.history.pushState(null, '', url.pathname + url.search + url.hash);
  };
  const [editingId, setEditingId] = useState<string | null>(null);
  useEffect(() => { setEditingId(readStored().doc?.id ?? null); }, []);

  const refresh = useCallback(async () => {
    if (!auth.client || !auth.session) return;
    try { setList(await listCharts(auth.client, { withUi: true, kind: 'all', onProgress: setList })); setError(null); }
    catch (e) { setError(t('my.error', { message: (e as Error).message ?? String(e) })); }
  }, [auth.client, auth.session, t]);
  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => { if (auth.session !== undefined) track('my_page_opened', { loggedIn: !!auth.session, oncePerPage: true }); }, [auth.session]);

  // マイチャートとスライドセットは別々に並べる（同じ一覧を、印で分ける）
  const pool = useMemo(() => (list ? list.filter((c) => c.isSet === (view === 'sets')) : null), [list, view]);
  const sel: FacetSelection = useMemo(() => ({ purpose: purposes, chart: charts, tag }), [purposes, charts, tag]);
  // 検索に当たるものの中で、目的・チャート・タグで絞る
  const searched = useMemo(() => {
    if (!pool) return null;
    const q = query.trim().toLowerCase();
    return pool.map((c) => ({ c, f: facetItem(c.ui, c.tags) }))
      .filter(({ c, f }) => !q || [c.name, c.title, c.ui?.recommendation?.consultation_text ?? '', c.ui?.origin?.title ?? '', tagSearchText(c.tags), facetSearchText(f)].join(' ').toLowerCase().includes(q));
  }, [pool, query]);
  const options = useMemo(() => facetOptions((searched ?? []).map((r) => r.f), sel, locale), [searched, sel, locale]);
  const shown = useMemo(() => {
    if (!searched) return null;
    const hit = searched.filter(({ f }) => matchesFacets(f, sel)).map(({ c }) => c);
    const by: Record<Sort, (a: ChartSummary, b: ChartSummary) => number> = {
      updated: (a, b) => b.updatedAt.localeCompare(a.updatedAt),
      created: (a, b) => b.createdAt.localeCompare(a.createdAt),
      name: (a, b) => (a.name || a.title).localeCompare(b.name || b.title, 'ja'),
    };
    return [...hit].sort(by[sort]);
  }, [searched, sel, sort]);

  const count = { charts: pool && view === 'charts' ? pool.length : list ? list.filter((c) => !c.isSet).length : null, sets: list ? list.filter((c) => c.isSet).length : null, stories: storyCount, drafts: draftCount, history: historyCount }[view];

  if (!auth.enabled) return <div className={my.wrap}><p className={css.note}>{t('my.disabled')}</p></div>;
  if (auth.session === undefined) return <div className={my.wrap}><p className={css.note}>{t('my.loading')}</p></div>;
  if (!auth.session) return <div className={my.wrap}><h1 className={my.title}>{t('my.title')}</h1><DraftsList /><p className={css.note}>{t('my.signedOut')}</p></div>;

  return (
    <div className={my.wrap}>
      <div className={my.head}>
        <div>
          <h1 className={my.title}>{t('my.title')}</h1>
          <p className={my.sub}>{t(`my.sub.${view}`)}{count != null ? ' · ' + t('my.count', { n: count }) : ''}</p>
        </div>
        <div className={my.headActions}>
          <Link href={NEW_HREF[view]} className={css.primary}>{t(`my.new.${view}`)}</Link>
        </div>
      </div>

      <div className={my.tabs} role="tablist">
        <button type="button" role="tab" className={my.tab} aria-selected={view === 'charts'} onClick={() => setView('charts')}>{t('my.tabCharts')}</button>
        <button type="button" role="tab" className={my.tab} aria-selected={view === 'sets'} onClick={() => setView('sets')}>{t('my.tabSets')}</button>
        {STORY_COACH_ENABLED && <button type="button" role="tab" className={my.tab} aria-selected={view === 'stories'} onClick={() => setView('stories')}>{t('my.tabStories')}</button>}
        <button type="button" role="tab" className={my.tab} aria-selected={view === 'drafts'} onClick={() => setView('drafts')}>{t('my.tabDrafts', { n: draftCount })}</button>
        {AI_ENABLED && <button type="button" role="tab" className={my.tab} aria-selected={view === 'history'} onClick={() => setView('history')}>{t('my.tabHistory')}</button>}
      </div>

      {/* 下書きは件数をタブに出すため、ほかのタブの時も読み込んでおく（表示はしない） */}
      <DraftsList onCount={setDraftCount} hidden={view !== 'drafts'} />
      {view === 'drafts' ? null : view === 'history' ? <HistoryList onCount={setHistoryCount} /> : view === 'stories' ? <StoriesList onCount={setStoryCount} /> : <>
      <div className={my.toolbar}>
        <input className={`${css.input} ${my.search}`} type="search" placeholder={t('my.search')} aria-label={t('my.search')} value={query} onChange={(e) => setQuery(e.target.value)} />
        <label className={my.sortLabel}>
          <span>{t('my.sort')}</span>
          <select className={css.select} value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
            {(['updated', 'created', 'name'] as const).map((s) => <option key={s} value={s}>{t(`my.sort.${s}`)}</option>)}
          </select>
        </label>
      </div>

      {(pool?.length ?? 0) > 0 && (
        <FilterBar
          resultCount={shown?.length ?? 0}
          onClear={() => { setPurposes([]); setCharts([]); setTag([]); }}
          facets={[
            { key: 'purpose', label: t('filter.purpose'), options: options.purpose, value: purposes, onChange: setPurposes },
            { key: 'chart', label: t('filter.chart'), options: options.chart, value: charts, onChange: setCharts },
            { key: 'tag', label: t('filter.tag'), options: options.tag, value: tag, onChange: setTag },
          ]}
        />
      )}
      {error && <p className={css.error} role="alert">{error}</p>}
      {!shown ? (
        !error && <p className={css.note}>{t('my.loading')}</p>
      ) : pool!.length === 0 ? (
        <p className={my.emptyBox}>{t(view === 'sets' ? 'my.emptySets' : 'my.empty')}</p>
      ) : shown.length === 0 ? (
        <p className={css.note}>{t('my.noMatch')}</p>
      ) : (
        <ul className={my.grid}>
          {shown.map((c) => <ChartCard key={c.id} chart={c} editing={c.id === editingId} onChanged={refresh} />)}
        </ul>
      )}
      </>}
    </div>
  );
}

function ChartCard({ chart: c, editing, onChanged }: { chart: ChartSummary; editing: boolean; onChanged: () => Promise<void> }) {
  const t = useT();
  const locale = useLocale();
  const auth = useAuth();
  const [renaming, setRenaming] = useState<string | null>(null);
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shownAt, setShownAt] = useState(0);
  // 「見る」：画面いっぱいにスライドを見る（何枚目から）
  const [viewing, setViewing] = useState<number | null>(null);
  const name = c.name || c.title || t('save.untitled');
  // スマホでは、開く先をかんたん修正にする（エディターはリンクで残す）
  const device = useDevice();
  const phone = device === 'phone';
  const openHref = phone ? `/quick?chart=${c.id}` : `/editor?chart=${c.id}`;
  const date = (iso: string) => new Date(iso).toLocaleString(locale === 'ja' ? 'ja-JP' : 'en-US', { dateStyle: 'medium', timeStyle: 'short' });

  async function act(fn: () => Promise<unknown>) {
    setBusy(true); setError(null);
    try { await fn(); await onChanged(); } catch (e) { setError(t('my.actionError', { message: (e as Error).message ?? String(e) })); } finally { setBusy(false); }
  }
  function submitRename(e: FormEvent) {
    e.preventDefault();
    const v = renaming?.trim();
    if (!v) return;
    void act(async () => { await renameChart(auth.client!, c.id, v); setRenaming(null); });
  }

  return (
    <li className={my.card}>
      {/* 絵を押すと「見る」（見たいだけの時に、編集に入らないように）。編集はボタン・名前から */}
      <ProjectThumbs project={c.ui ?? null} onOpen={c.ui ? (i) => setViewing(i) : undefined} label={`${t('my.view')}：${name}`} badge={editing ? t('save.current') : undefined} onIndex={setShownAt} />
      {viewing != null && c.ui && <SlideViewer project={c.ui} title={name} start={viewing} onClose={() => setViewing(null)} />}
      <div className={my.body}>
        {renaming != null ? (
          <form onSubmit={submitRename} className={my.renameForm}>
            <input className={css.input} autoFocus aria-label={t('save.nameLabel')} value={renaming} onChange={(e) => setRenaming(e.target.value)} />
            <div className={css.buttons}>
              <button type="submit" className={css.primary} disabled={busy || !renaming.trim()}>{t('save.renameConfirm')}</button>
              <button type="button" className="btn" disabled={busy} onClick={() => setRenaming(null)}>{t('save.cancel')}</button>
            </div>
          </form>
        ) : (
          <>
            <h2 className={my.name}><Link href={openHref}>{name}</Link></h2>
            {c.title && c.title !== c.name && <p className={my.slideTitle}>{c.title}</p>}
            {c.ui && <p className={my.meta}>{facetSummary(c.ui, locale, (n) => t('filter.more', { n }), shownAt)}</p>}
            {c.ui?.origin && <p className={my.consult}>{t('context.fromLibrary', { title: c.ui.origin.title })}</p>}
            {!c.ui?.origin && c.ui?.recommendation?.consultation_text && <p className={my.consult} title={c.ui.recommendation.consultation_text}>{t('my.consultation', { text: c.ui.recommendation.consultation_text })}</p>}
          </>
        )}
        <CardTags tags={c.tags} />
        <p className={my.meta}>{t('save.updated', { date: date(c.updatedAt), version: c.version })}</p>
        {renaming == null && <div className={my.actions}>
          {c.ui && <button type="button" className={css.linkBtn} onClick={() => setViewing(shownAt)}>{t('my.view')}</button>}
          {phone
            ? <><Link href={openHref} className={css.linkBtn}>{t('quick.link')}</Link><Link href={`/editor?chart=${c.id}`} className={css.linkBtn}>{t('quick.openEditor')}</Link></>
            : <><Link href={openHref} className={css.linkBtn}>{t('my.edit')}</Link>{device === 'tablet' && <Link href={`/quick?chart=${c.id}`} className={css.linkBtn}>{t('quick.link')}</Link>}</>}
          <button type="button" className={css.linkBtn} disabled={busy} onClick={() => setRenaming(c.name || c.title)}>{t('save.rename')}</button>
          <button type="button" className={css.linkBtn} disabled={busy} onClick={() => act(() => duplicateChart(auth.client!, c.id, t('my.copySuffix', { name })))}>{t('my.duplicate')}</button>
          <button type="button" className={css.linkBtn} disabled={busy} onClick={async () => {
            if (await confirm({ title: t('confirm.chartTitle', { name }), body: t('confirm.chartBody'), ok: t('confirm.delete'), danger: true })) void act(() => deleteChart(auth.client!, c.id));
          }}>{t('save.delete')}</button>
        </div>}
        {error && <p className={css.error} role="alert">{error}</p>}
      </div>
    </li>
  );
}
