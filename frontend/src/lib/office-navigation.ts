import { ScanLine, ArrowLeftRight, ChartLine, Wrench, BookOpenText, CreditCard, Home, Landmark, Megaphone, NotebookTabs, ReceiptText, CalendarDays, WalletCards, type LucideIcon } from "lucide-react";

export type OfficeSection = "home" | "notices" | "meetings" | "hospitals" | "workshop-repairs" | "work-logs" | "mri-tracking" | "research-notes" | "manuals" | "schedules" | "accounting";
type MenuItem = { href: string; label: string; sidebarLabel?: string; icon: LucideIcon };

// List, detail and writing screens share the same labels, order and icons.
type OfficeItem = MenuItem & { id: OfficeSection };

export const dailyOffice: OfficeItem[] = [
  { id: "home", href: "/", label: "업무 홈", icon: Home },
  { id: "workshop-repairs", href: "/workshop-repairs", label: "수리 기록", icon: Wrench },
  { id: "research-notes", href: "/research-notes", label: "연구개발 관리", icon: NotebookTabs },
  { id: "mri-tracking", href: "/mri-tracking", label: "국내 영상장비 추적", icon: ScanLine },
];

export const officeResources: OfficeItem[] = [
  { id: "notices", href: "/notices", label: "공지사항", icon: Megaphone },
  { id: "meetings", href: "/meetings", label: "주간 회의록", icon: NotebookTabs },
  { id: "manuals", href: "/manuals", label: "업무 매뉴얼", icon: BookOpenText },
];

export const officeNavigation: OfficeItem[] = [
  ...dailyOffice,
  ...officeResources,
  { id: "accounting", href: "/accounting", label: "회계", icon: WalletCards },
];

export const dailyAccounting: MenuItem[] = [
  { href: "/accounting", label: "대시보드", icon: WalletCards },
  { href: "/accounting/plans", label: "입출금 계획", icon: CalendarDays },
  { href: "/accounting/banks", label: "은행거래", icon: Landmark },
  { href: "/accounting/cards", label: "카드내역 · 결제예정", sidebarLabel: "카드내역", icon: CreditCard },
  { href: "/accounting/tax-invoices", label: "세금계산서", icon: ReceiptText },
];

export const financeNavigation: MenuItem[] = [
  { href: "/accounting/forecast", label: "자금예측", icon: ChartLine },
  { href: "/accounting/receivables", label: "미수금 · 미지급금", icon: ArrowLeftRight },
  { href: "/accounting/financing", label: "차입금 · 가수금", icon: Landmark },
  { href: "/accounting/equipment", label: "장비별 손익", icon: ChartLine },
  { href: "/accounting/ledger", label: "거래처 원장 · 부가세", icon: BookOpenText },
];

export const accountingNavigation = [...dailyAccounting, ...financeNavigation];
