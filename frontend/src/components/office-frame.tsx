"use client";

import { useEffect, useState, type PointerEvent } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, ChevronLeft, ChevronRight, LogOut, Settings, X, ALargeSmall, Moon, Sun } from "lucide-react";
import { accountingNavigation, dailyAccounting, dailyOffice, financeNavigation, officeNavigation, officeResources } from "@/lib/office-navigation";
import { useApiQuery } from "@/lib/use-api-query";
import { api } from "@/lib/api";

import { useAccountingInputViewport } from "./use-accounting-input-viewport";
import { usePreferences } from "./preferences-provider";
import { OfficeDrawer } from "./office-drawer";
import PortalPage from "./portal-page";
import { OfficeTabPath } from "./office-tab-context";

// Some touch browsers delay :active until the tap is recognized. Keep native
// scrolling, pointer capture and activation intact, including in modal dialogs.
function showAccountingPress(event: PointerEvent<HTMLDivElement>) {
  if (!event.isPrimary || event.pointerType === "mouse") return;
  const control = (event.target as Element).closest<HTMLElement>(
    'button, a[href], summary, .accounting-mobile-navigation select, .file-controls label, .repeat-choice, .repeat-all, .excel-filter-values label',
  );
  if (!control?.closest('.accounting-office, .sidebar, .office-tabs, .accounting-mobile-navigation')) return;
  if (control.matches(':disabled, [aria-disabled="true"]') || control.querySelector(":disabled")) return;
  control.dataset.touchPressed = "true";
}

function clearAccountingPress(event: PointerEvent<HTMLDivElement>) {
  if (event.isPrimary) event.currentTarget.querySelector("[data-touch-pressed]")?.removeAttribute("data-touch-pressed");
}

const accountingPress = {
  onPointerDown: showAccountingPress,
  onPointerUp: clearAccountingPress,
  onPointerCancel: clearAccountingPress,
  onLostPointerCapture: clearAccountingPress,
};

const menuItems = [...accountingNavigation, ...officeNavigation];
const isMenuPath = (path: string) => menuItems.some(item => item.href === path);

const internalGroups = [
  { id: "office", label: "사내 업무", items: dailyOffice },
  { id: "resources", label: "공지·회의·자료", items: officeResources },
] as const;
const accountingGroups = [
  { id: "accounting", label: "회계", items: dailyAccounting },
  { id: "finance", label: "재무 관리", items: financeNavigation },
] as const;

type GroupId = (typeof internalGroups | typeof accountingGroups)[number]["id"];

type User = { name: string; role: "ADMIN" | "ACCOUNTING" | "USER" };

export default function OfficeFrame({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const { dark, largeText, toggleDark, toggleLargeText } = usePreferences();
  const router = useRouter();
  useAccountingInputViewport(pathname.split("/")[1] === "accounting");
  const workshopRecordPage = pathname.startsWith("/workshop-repairs/");
  const tabPath = workshopRecordPage ? "/workshop-repairs"
    : /^\/accounting\/tax-invoices\/(?:[1-9]\d*|recurring|purchases(?:\/[1-9]\d*)?)$/.test(pathname) ? "/accounting/tax-invoices" : pathname;
  const isLogin = pathname === "/login";
  const [tabs, setTabs] = useState<string[]>([]);
  const [tabRoutes, setTabRoutes] = useState<Record<string, string>>({});
  function keepActiveTab(event: React.MouseEvent<HTMLAnchorElement>, href: string) {
    if (pathname === href && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) event.preventDefault();
  }
  const openTabs = isLogin ? [] : Array.from(new Set([...tabs, ...(isMenuPath(tabPath) ? [tabPath] : [])]));
  useEffect(() => {
    if (isLogin) { setTabs([]); setTabRoutes({}); return; }
    if (isMenuPath(tabPath)) setTabs(previous => previous.includes(tabPath) ? previous : [...previous, tabPath]);
    if (tabPath === "/accounting/tax-invoices") {
      setTabRoutes(previous => previous[tabPath] === pathname ? previous : {...previous, [tabPath]: pathname});
    }
  }, [pathname, tabPath, isLogin]);
  function closeTab(path: string) {
    const remaining = openTabs.filter(item => item !== path);
    setTabs(remaining);
    setTabRoutes(previous => {
      const routes = {...previous};
      delete routes[path];
      return routes;
    });
    const previousTab = remaining[Math.max(0, openTabs.indexOf(path) - 1)] ?? "/";
    if (tabPath === path) router.push(tabRoutes[previousTab] ?? previousTab);
  }
  useEffect(() => {
    document.querySelector('.office-tab.active')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [pathname]);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => {
    try { setCollapsed(localStorage.getItem("office-sidebar-collapsed") === "true"); } catch {}
  }, []);
  function toggleSidebar() {
    setCollapsed(value => {
      const next = !value;
      try { localStorage.setItem("office-sidebar-collapsed", String(next)); } catch {}
      return next;
    });
  }
  useEffect(() => {
    if (isLogin) return;
    function onKeyDown(event: KeyboardEvent) {
      const target = event.target;
      if (event.defaultPrevented || event.repeat || event.altKey || event.shiftKey ||
          !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "b" ||
          (target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [role='textbox']")))) return;
      event.preventDefault();
      toggleSidebar();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isLogin]);
  const sidebarAction = collapsed ? "사이드바 펼치기" : "사이드바 접기";
  const me = useApiQuery<User>("/auth/me", !isLogin).data;
  const segments = pathname.split("/").filter(Boolean);
  const section = ["write", "edit"].includes(segments[0]) ? segments[1] : segments[0] ?? "home";
  const active = section === "repairs" ? "hospitals" : section;
  const currentItem = menuItems.find(item => item.href === pathname)
    ?? (section === "accounting" ? accountingNavigation.find(item => item.href !== "/accounting" && pathname.startsWith(item.href)) : officeNavigation.find(item => item.id === active));

  const canUseAccounting = me?.role === "ADMIN" || me?.role === "ACCOUNTING";
  const onFinance = financeNavigation.some(item => item.href === currentItem?.href);
  const onResources = officeResources.some(item => item.href === currentItem?.href);
  const [expandedGroups, setExpandedGroups] = useState({
    accounting: true, finance: onFinance, office: !onFinance, resources: onResources,
  });
  useEffect(() => {
    setExpandedGroups(previous => ({
      accounting: section === "accounting" || previous.accounting,
      finance: onFinance,
      office: !onFinance,
      resources: onResources,
    }));
  }, [pathname, section, onFinance, onResources]);

  function toggleGroup(id: GroupId) {
    setExpandedGroups(previous => {
      const opening = !previous[id];
      const next = { ...previous, [id]: opening };
      // Finance shares the available space with both internal groups.
      if (opening && id === "finance") {
        next.office = false;
        next.resources = false;
      } else if (opening && (id === "office" || id === "resources")) {
        next.finance = false;
      }
      return next;
    });
  }

  const groups = canUseAccounting ? [...accountingGroups, ...internalGroups] : internalGroups;

  async function logout() {
    await api("/auth/logout", { method: "POST" });
    router.replace("/login");
  }
  if (isLogin) return children;
  return <div data-internal={section !== "accounting" || undefined} data-accounting={section === "accounting" || undefined} {...(section === "accounting" && accountingPress)}
    className={`office-frame${collapsed ? " sidebar-collapsed" : ""}`}>
    <div className="office-product-bar"><Link className="office-product-name" href="/">PENTA <span>OFFICE</span></Link><nav aria-label="업무 영역"><Link href="/" aria-current={section !== "accounting" ? "page" : undefined}>사내 업무</Link>{canUseAccounting && <Link href="/accounting" aria-current={section === "accounting" ? "page" : undefined}>회계·자금관리</Link>}</nav><div className="office-preferences"><button onClick={toggleLargeText} aria-label="큰 글씨 모드" aria-pressed={largeText} title="큰 글씨 모드"><ALargeSmall size={18} /></button><button onClick={toggleDark} aria-label="다크 모드" aria-pressed={dark} title={dark ? "라이트 모드로 변경" : "다크 모드로 변경"}>{dark ? <Sun size={17} /> : <Moon size={17} />}</button><span className="office-product-user">{me?.name}</span></div></div>
    <div className="office-location-bar"><span>{section === "accounting" ? "회계·자금관리" : "사내 업무"}</span><nav className="office-tabs" aria-label="열린 업무 탭">{openTabs.map(path => <div key={path} className={`office-tab${tabPath === path ? " active" : ""}`}>
      <Link href={tabPath === path ? pathname : tabRoutes[path] ?? path} onClick={event => keepActiveTab(event, tabPath === path ? pathname : tabRoutes[path] ?? path)} aria-current={tabPath === path ? "page" : undefined}>{menuItems.find(item => item.href === path)?.label}</Link>
      {openTabs.length > 1 && <button type="button" onClick={() => closeTab(path)} aria-label={`${menuItems.find(item => item.href === path)?.label} 탭 닫기`}><X size={13} /></button>}
    </div>)}{!isMenuPath(tabPath) && <div className="office-tab active"><span>{currentItem?.label ?? "상세 보기"}</span></div>}</nav></div>
    {section !== "accounting" && <nav className="internal-mobile-menu" aria-label="사내 업무 메뉴">
      <select aria-label="사내 업무 메뉴" value={["admin", "emergency"].includes(section) ? `/${section}` : officeNavigation.find(item=>item.id===active)?.href ?? "/"}
        onChange={event=>router.push(event.target.value)}>
        {internalGroups.map(group => <optgroup key={group.id} label={group.label}>
          {group.items.map(item => <option key={item.href} value={item.href}>{item.label}</option>)}
        </optgroup>)}
        {me?.role==="ADMIN" && <>
          <option value="/admin">구성원 관리</option>
          <option value="/emergency">비상연락망</option>
        </>}
      </select>
      <Link href="/workshop-repairs/new">수리 작성</Link>
      <Link href="/research-notes?new=1">노트 작성</Link>
      {me && <button type="button" aria-label="로그아웃" onClick={logout}><LogOut size={18}/></button>}
    </nav>}
    {section === "accounting" && canUseAccounting && <label className="accounting-mobile-navigation">
      <span>회계 메뉴</span>
      <select aria-label="회계 메뉴" value={currentItem?.href ?? "/accounting"} onChange={event => router.push(event.target.value)}>
        {accountingGroups.map(group => <optgroup key={group.label} label={group.label}>
          {group.items.map(item => <option key={item.href} value={item.href}>{item.label}</option>)}
        </optgroup>)}
      </select>
    </label>}
    <button type="button" className="sidebar-toggle" onClick={toggleSidebar} aria-label={sidebarAction}
      aria-controls="office-sidebar" aria-expanded={!collapsed} aria-keyshortcuts="Meta+B Control+B"
       >
      {collapsed ? <ChevronRight aria-hidden /> : <ChevronLeft aria-hidden />}
    </button>
    <button type="button" className="sidebar-edge-toggle" tabIndex={-1} aria-hidden="true" onClick={toggleSidebar}  />
    <aside id="office-sidebar" className="sidebar record-sidebar" aria-label="주 메뉴">
      <Link className="logo" href="/" aria-label="업무 홈으로 이동"><Image className="brand-symbol" src="/favicon/android-chrome-192x192.png" width={42} height={42} alt="" priority /><b>PENTA <small>OFFICE</small></b></Link>
      <div className="sidebar-menus">
        {groups.map(({ id, label, items }) => {
          const expanded = expandedGroups[id];
          return <nav key={id} aria-label={label} data-expanded={expanded}>
            <h2 className="sidebar-group-title">
              <button type="button" aria-expanded={expanded} onClick={() => toggleGroup(id)}>
                {label}
                {expanded ? <ChevronDown aria-hidden /> : <ChevronRight aria-hidden />}
              </button>
            </h2>
            {items.map(item => {
              const { href, icon: Icon } = item;
              const selected = currentItem?.href === href;
              const title = item.sidebarLabel ?? item.label;
              return <Link key={href} href={href} onClick={event => keepActiveTab(event, href)}
                title={collapsed ? item.label : undefined} aria-label={title}
                className={selected ? "active" : ""} aria-current={selected ? "page" : undefined}>
                <Icon aria-hidden /><span>{title}</span>
              </Link>;
            })}
          </nav>;
        })}
      </div>
      {me?.role === "ADMIN" && <div className="nav-bottom"><span>관리</span><button className={["admin", "emergency"].includes(section) ? "active" : ""} onClick={() => router.push("/admin")} aria-label="구성원·비상연락망" title={collapsed ? "구성원·비상연락망" : undefined}><Settings aria-hidden /><span>구성원·비상연락망</span></button></div>}
      {me && <div className="profile"><div className="avatar">{me.name.slice(0,1)}</div><div><strong>{me.name}</strong><small>{me.role === "ADMIN" ? "관리자" : me.role === "ACCOUNTING" ? "회계 담당자" : "구성원"}</small></div><button onClick={logout} aria-label="로그아웃"><LogOut aria-hidden /></button></div>}
    </aside>
    {openTabs.map(path => <div className="office-tab-panel" key={path} hidden={tabPath !== path}>
      <OfficeTabPath.Provider value={workshopRecordPage && path === tabPath ? path : path === tabPath ? pathname : tabRoutes[path] ?? path}><PortalPage /></OfficeTabPath.Provider>
    </div>)}
    {workshopRecordPage && <OfficeDrawer key={pathname} title={pathname.endsWith("/new") ? "수리 기록 작성" : pathname.endsWith("/edit") ? "수리 기록 수정" : "수리 기록 상세"} onClose={() => router.replace("/workshop-repairs")}>
      <div className="internal-office">{children}</div>
    </OfficeDrawer>}
    {!isMenuPath(tabPath) && children}
  </div>;
}
