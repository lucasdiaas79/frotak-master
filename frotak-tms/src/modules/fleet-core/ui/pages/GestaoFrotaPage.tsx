import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, ReactNode } from "react";
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  TouchSensor,
  closestCenter,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { DragEndEvent, DragStartEvent } from "@dnd-kit/core";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronRight,
  ClipboardCheck,
  Clock3,
  Container,
  Download,
  Eye,
  FileCheck2,
  FileClock,
  FileText,
  FilterX,
  History,
  ListChecks,
  MapPin,
  MessageCircle,
  PackageCheck,
  GripVertical,
  RefreshCw,
  RouteIcon,
  Search,
  SearchCheck,
  Send,
  ShieldCheck,
  Paperclip,
  Truck,
  Upload,
  User,
  X,
  XCircle,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { ManualMoveDialog } from "@/modules/fleet-core/ui/ManualMoveDialog";
import { ShareFreightPanel } from "@/components/fleet/ShareFreightPanel";
import { DriverLinkPanel } from "@/components/fleet/DriverLinkPanel";
import { Modal } from "@/components/Modal";
import { PageHeader } from "@/components/PageHeader";
import { StatusBadge } from "@/components/StatusBadge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatRelative } from "@/lib/format";
import {
  createLongTripFreightsOperation,
  getWorkspaceTenantSettings,
  listFreightDocuments,
  listLegacyPartnerLinks,
  recordFleetEvent,
  updateFreightDocumentStatus,
  uploadFreightDocument,
} from "@/modules/fleet-core/container";
import type { LegacyPartnerLink } from "@/modules/fleet-core/domain/fleetOperations";
import {
  advanceFreightStage as advanceFreightStageOperation,
  applyFinalFreightCommand,
  createFreightOperation,
} from "@/modules/fleet-core/application/freightOperations";
import {
  FREIGHT_STAGES,
  formatFreightCode,
  freightMacroStageById,
  freightMacroStagesFor,
  freightStageById,
  freightStageIndex,
  isFinalFreightStage,
  macroStageOfVehicle,
  macroStageReachedDocumentation,
  stageOfVehicle,
  stageFromLegacyStatus,
} from "@/modules/fleet-core/domain/freightWorkflow";
import type {
  FreightBoardProfile,
  FreightMacroStage,
  FreightMacroStageId,
  FreightStage,
  FreightStageId,
  FreightTone,
} from "@/modules/fleet-core/domain/freightWorkflow";
import { useFleet } from "@/modules/fleet-core/container";
import {
  manualTargetMacroStage,
  nextDriverStepTarget,
  smartflowCteReady,
} from "@/modules/fleet-core/domain/freightKanban";
import type { ManualTargetCode } from "@/modules/fleet-core/domain/freightKanban";
import {
  belongsToSegment,
  countBySegment,
  resolveFleetType,
  smartflowSearchText,
} from "@/modules/smartflow-docs/domain/board";
import { ciotArchiveWarning } from "@/modules/smartflow-docs/domain/ciot";
import { mdfeArchiveWarning } from "@/modules/smartflow-docs/domain/mdfe";
import {
  DEFAULT_FLEET_SEGMENT,
  FLEET_SEGMENTS,
  parseFleetSegment,
} from "@/modules/smartflow-docs/domain/fleetType";
import type { FleetSegment, FleetType } from "@/modules/smartflow-docs/domain/fleetType";
import { docStatusInfo } from "@/modules/smartflow-docs/domain/microstatus";
import type { DocStatusInfo } from "@/modules/smartflow-docs/domain/microstatus";
import type { FreightSmartflowState } from "@/modules/smartflow-docs/domain/types";
import {
  DocStatusBadge,
  DocStreamDots,
  LegacyFlowBadge,
} from "@/modules/smartflow-docs/ui/DocStatusBadge";
import { FleetSegmentTabs } from "@/modules/smartflow-docs/ui/FleetSegmentTabs";
import { SmartflowFreightPanel } from "@/modules/smartflow-docs/ui/SmartflowFreightPanel";
import { useSmartflowBoard } from "@/modules/smartflow-docs/ui/useSmartflowBoard";
import { perfRender } from "@/lib/performance";
import {
  getFinancialAccess,
  getFinancialIntegrationSettings,
  listFinancialPartners,
} from "@/modules/financial/container";
import type {
  BusinessPartner,
  FinancialIntegrationSettings,
} from "@/modules/financial/domain/types";
import {
  vehicleTrailerIds,
  vehicleTrailerLabel,
} from "@/modules/fleet-core/domain/vehicleTrailers";
import {
  ALL_STATUSES,
  UFS,
  VEHICLE_SITUATION_LABEL,
  VEHICLE_STATUS_LABEL,
  isAvailableVehicleStatus,
  isAvailableVehicleSituation,
  statusGroup,
} from "@/lib/types";
import type {
  Driver,
  FreightDocument,
  FreightPaymentType,
  FreightPricingMode,
  Product,
  Recipient,
  Sender,
  Trailer,
  Vehicle,
  VehicleSituation,
  VehicleStatus,
} from "@/lib/types";
import { cn } from "@/lib/utils";

type Situacao = "all" | "operacao" | "parado" | "quebrado" | "manutencao" | "sem-vinculo";
type ViewMode = "pipeline" | "table";
type DemandMode = "create" | "detail";
type FreightCreateMode = "individual" | "group" | "long-trip";
type DocumentKind = "note" | "cte";
type FinalCommand = "RETORNO_SOLICITADO" | "PRONTO_NOVO_FRETE";
type AssetAssignmentMode = "fixed_vehicle" | "manual_per_freight";

interface LocalDocument {
  id?: string;
  name: string;
  uploadedAt: string;
  status: "recebido" | "em-conferencia" | "aprovado" | "anexado" | "rejeitado";
  url?: string;
  source?: FreightDocument["source"];
  mimeType?: string;
  resentAfterRejection?: boolean;
}

interface FreightDocuments {
  note?: LocalDocument;
  cte?: LocalDocument;
}

interface FreightDemand extends Vehicle {
  code: string;
  stage: FreightStage;
  macroStage: FreightMacroStage;
  microStatus: MicroStatus;
  driver?: Driver;
  trailer?: Trailer;
  trailerLabel: string;
  implementModels: string[];
  implementModelLabel: string;
  sender?: Sender;
  recipient?: Recipient;
  product?: Product;
  documents: FreightDocuments;
  situacao: Exclude<Situacao, "all">;
  /**
   * SmartFlow ligado: classificação do frete (segmento do Kanban) e estado documental. Frete do
   * fluxo antigo (D83) fica sem o estado: o quadro trata como antes do SmartFlow.
   */
  fleetType?: FleetType;
  smartflow?: FreightSmartflowState;
  /** Em andamento quando o SmartFlow foi ligado (D83). */
  smartflowLegacy?: boolean;
}

interface MicroStatus {
  label: string;
  tone: FreightTone;
  urgent?: boolean;
}

interface AvailableDriverResource {
  id: string;
  driver?: Driver;
  vehicle: Vehicle;
  trailer?: Trailer;
  trailerLabel: string;
  implementModels: string[];
  implementModelLabel: string;
  implementModel: string;
  cityLabel: string;
  fleetType: FleetType;
}

const FLEET_SEGMENT_STORAGE_KEY = "frotak-smartflow-segment";

function readStoredSegment(): FleetSegment {
  if (typeof window === "undefined") return DEFAULT_FLEET_SEGMENT;
  return (
    parseFleetSegment(window.localStorage.getItem(FLEET_SEGMENT_STORAGE_KEY)) ??
    DEFAULT_FLEET_SEGMENT
  );
}

// Microstatus documental no card da coluna Documentação (demanda 03): rejeição pisca como a nota
// rejeitada de hoje.
function microStatusFromDoc(info: DocStatusInfo): MicroStatus {
  const label = info.shortLabel ?? info.label;
  if (info.tone === "danger") return { label, tone: "warning", urgent: true };
  if (info.tone === "info") return { label, tone: "info" };
  if (info.tone === "success") return { label, tone: "success" };
  if (info.tone === "muted") return { label, tone: "muted" };
  return { label, tone: "warning" };
}

interface FreightFormState {
  vehicleId: string;
  driverId: string;
  trailerId: string;
  senderId: string;
  recipientId: string;
  productId: string;
  freightPricingMode: FreightPricingMode;
  freightValue: string;
  freightTonPrice: string;
  freightPaymentType: FreightPaymentType | "";
  paymentTermDays: string;
  paymentTermTouched: boolean;
  observations: string;
  attachments?: File[];
}

interface GroupFreightFormState {
  senderId: string;
  recipientId: string;
  productId: string;
  freightPricingMode: FreightPricingMode;
  freightValue: string;
  freightTonPrice: string;
  freightPaymentType: FreightPaymentType | "";
  paymentTermDays: string;
  paymentTermTouched: boolean;
  observations: string;
  vehicleIds: string[];
}

interface LongTripFormState {
  vehicleId: string;
  driverId: string;
  segments: FreightFormState[];
}

const EMPTY_FORM: FreightFormState = {
  vehicleId: "",
  driverId: "",
  trailerId: "",
  senderId: "",
  recipientId: "",
  productId: "",
  freightPricingMode: "fixed",
  freightValue: "",
  freightTonPrice: "",
  freightPaymentType: "",
  paymentTermDays: "",
  paymentTermTouched: false,
  observations: "",
};

const EMPTY_GROUP_FORM: GroupFreightFormState = {
  senderId: "",
  recipientId: "",
  productId: "",
  freightPricingMode: "fixed",
  freightValue: "",
  freightTonPrice: "",
  freightPaymentType: "",
  paymentTermDays: "",
  paymentTermTouched: false,
  observations: "",
  vehicleIds: [],
};

const EMPTY_LONG_TRIP_FORM: LongTripFormState = {
  vehicleId: "",
  driverId: "",
  segments: [{ ...EMPTY_FORM }],
};

const STAGE_ICONS: Record<FreightStageId, LucideIcon> = {
  DISPONIVEL: ClipboardCheck,
  EM_ROTA_CARREGAR: RouteIcon,
  AGUARDANDO_NOTA: FileClock,
  NOTA_EM_CONFERENCIA: SearchCheck,
  NOTA_APROVADA_AG_CTE: FileCheck2,
  CTE_GERADA_AG_CONFIRMACAO_MOTORISTA: Send,
  EM_ROTA_ENTREGA: Truck,
  ENTREGUE_AG_FINALIZACAO: PackageCheck,
  ENTREGA_FINALIZADA: CheckCircle2,
};

const MACRO_STAGE_ICONS: Record<FreightMacroStageId, LucideIcon> = {
  DISPONIVEIS: ClipboardCheck,
  INDO_CARREGAR: RouteIcon,
  AGUARDANDO_CTE: FileCheck2,
  EM_ROTA_ENTREGA: Truck,
  ROTA_FINALIZADA: CheckCircle2,
};

const TONE_CLASS: Record<FreightTone, string> = {
  primary: "border-primary/25 bg-primary/10 text-primary",
  success: "border-success/25 bg-success/10 text-success",
  warning: "border-warning/25 bg-warning/10 text-warning",
  maintenance: "border-maintenance/25 bg-maintenance/10 text-maintenance",
  muted: "border-border bg-muted/50 text-muted-foreground",
  info: "border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300",
};

const CARD_TONE_CLASS: Record<FreightTone, string> = {
  primary: "border-primary/35 hover:border-primary/55",
  success: "border-success/35 hover:border-success/55",
  warning: "border-warning/40 hover:border-warning/60",
  maintenance: "border-maintenance/40 hover:border-maintenance/60",
  muted: "border-border hover:border-muted-foreground/35",
  info: "border-blue-500/40 hover:border-blue-500/60",
};

const SITUACAO_LABEL: Record<Exclude<Situacao, "all">, string> = {
  operacao: "Em rota",
  parado: "Parado",
  quebrado: "Quebrado",
  manutencao: "Manutenção",
  "sem-vinculo": "Sem vínculo",
};

const SITUACAO_TONE: Record<Exclude<Situacao, "all">, string> = {
  operacao: "border-success/25 bg-success/10 text-success",
  parado: "border-warning/25 bg-warning/10 text-warning",
  quebrado: "border-destructive/25 bg-destructive/10 text-destructive",
  manutencao: "border-maintenance/25 bg-maintenance/10 text-maintenance",
  "sem-vinculo": "border-border bg-muted/50 text-muted-foreground",
};

const PIPELINE_SITUACOES: Array<Exclude<Situacao, "all">> = ["operacao", "parado"];
const TABLE_SITUACOES: Array<Exclude<Situacao, "all">> = [
  "operacao",
  "parado",
  "quebrado",
  "manutencao",
  "sem-vinculo",
];

const moneyFormatter = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

function formatMoney(value?: number) {
  return typeof value === "number" && Number.isFinite(value) ? moneyFormatter.format(value) : "-";
}

function cardValue(value?: string | null) {
  return value?.trim() || "—";
}

function cardTrailerLabel(trailer?: Trailer) {
  return cardValue(trailer?.implementModel);
}

function cardProductLabel(product?: Product) {
  return cardValue(product?.name);
}

function cardLocationLabel(city?: string | null, state?: string | null) {
  const cityLabel = city?.trim();
  const stateLabel = state?.trim();
  if (cityLabel && stateLabel) return `${cityLabel} - ${stateLabel}`;
  return cardValue(cityLabel || stateLabel);
}

function cardRouteLabel(sender?: Sender, recipient?: Recipient) {
  return `${cardLocationLabel(sender?.city, sender?.state)} → ${cardLocationLabel(
    recipient?.city,
    recipient?.state,
  )}`;
}

function uniqueNonEmpty(values: Array<string | null | undefined>) {
  return [...new Set(values.map((value) => value?.trim()).filter(Boolean) as string[])];
}

function parseFreightValue(value: string) {
  const cleaned = value.replace(/[^\d,.-]/g, "").trim();
  if (!cleaned) return undefined;
  const normalized = cleaned.includes(",") ? cleaned.replace(/\./g, "").replace(",", ".") : cleaned;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

const INTERNAL_FREIGHT_ICMS_RATES: Record<string, number> = {
  AC: 19,
  AL: 20.5,
  AP: 18,
  AM: 20,
  BA: 20.5,
  CE: 20,
  DF: 20,
  ES: 12,
  GO: 19,
  MA: 23,
  MT: 17,
  MS: 17,
  MG: 18,
  PA: 19,
  PB: 20,
  PR: 12,
  PE: 20.5,
  PI: 22.5,
  RJ: 22,
  RN: 20,
  RS: 12,
  RO: 19.5,
  RR: 20,
  SC: 17,
  SP: 12,
  SE: 19,
  TO: 20,
};

const SOUTH_SOUTHEAST_EXCEPT_ES = new Set(["SP", "RJ", "MG", "PR", "SC", "RS"]);

function normalizeUf(value?: string | null) {
  const uf = value?.trim().toUpperCase();
  return uf && INTERNAL_FREIGHT_ICMS_RATES[uf] !== undefined ? uf : undefined;
}

function freightIcmsRate(originState?: string | null, destinationState?: string | null) {
  const origin = normalizeUf(originState);
  const destination = normalizeUf(destinationState);
  if (!origin || !destination) return 0;
  if (origin === destination) return INTERNAL_FREIGHT_ICMS_RATES[origin] ?? 0;
  if (SOUTH_SOUTHEAST_EXCEPT_ES.has(origin) && !SOUTH_SOUTHEAST_EXCEPT_ES.has(destination)) {
    return 7;
  }
  return 12;
}

function freightIcmsPreview(
  originState?: string | null,
  destinationState?: string | null,
  gross?: number,
) {
  const origin = normalizeUf(originState);
  const destination = normalizeUf(destinationState);
  const rate = freightIcmsRate(originState, destinationState);
  const taxValue = gross ? Number(((gross * rate) / 100).toFixed(2)) : undefined;
  const netValue =
    gross && taxValue !== undefined ? Number((gross - taxValue).toFixed(2)) : undefined;
  const rule =
    !origin || !destination
      ? "UF pendente"
      : origin === destination
        ? `Interno ${origin}`
        : rate === 7
          ? "Interestadual 7%"
          : "Interestadual 12%";
  return { origin, destination, rate, taxValue, netValue, rule };
}

function pricingSummary(mode: FreightPricingMode, fixedValue?: number, tonPrice?: number) {
  if (mode === "per_ton") return tonPrice ? `${formatMoney(tonPrice)} / ton` : "Por tonelada";
  return formatMoney(fixedValue);
}

function FreightTaxPreviewCard({
  preview,
  pricingMode,
  className,
}: {
  preview: ReturnType<typeof freightIcmsPreview>;
  pricingMode: FreightPricingMode;
  className?: string;
}) {
  const hasRoute = Boolean(preview.origin && preview.destination);
  return (
    <div className={cn("rounded-2xl border border-border/80 bg-surface-2/45 px-4 py-3", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="label-tiny">ICMS do frete</p>
          <strong className="text-[13px] text-foreground">
            {hasRoute
              ? `${preview.rule} - ${preview.rate.toLocaleString("pt-BR")}%`
              : "Informe origem e destino"}
          </strong>
        </div>
        <span className="rounded-full border border-primary/20 bg-primary/10 px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.12em] text-primary">
          Automatico
        </span>
      </div>
      <div className="mt-3 grid gap-2 text-[12px] text-muted-foreground sm:grid-cols-3">
        <span>
          Origem/Destino{" "}
          <strong className="block text-foreground">
            {preview.origin ?? "-"}
            {" -> "}
            {preview.destination ?? "-"}
          </strong>
        </span>
        <span>
          ICMS estimado{" "}
          <strong className="block text-foreground">{formatMoney(preview.taxValue)}</strong>
        </span>
        <span>
          {pricingMode === "per_ton" ? "Liquido apos descarga" : "Liquido estimado"}
          <strong className="block text-foreground">{formatMoney(preview.netValue)}</strong>
        </span>
      </div>
    </div>
  );
}

function parsePaymentTermDays(value: string) {
  const cleaned = value.replace(/[^\d]/g, "").trim();
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : null;
}

function isAssetAssignmentMode(value: unknown): value is AssetAssignmentMode {
  return value === "fixed_vehicle" || value === "manual_per_freight";
}

function readAssetAssignmentMode(settings: unknown): AssetAssignmentMode {
  const record =
    settings && typeof settings === "object" ? (settings as Record<string, unknown>) : {};
  const driverApp =
    record.driverApp && typeof record.driverApp === "object"
      ? (record.driverApp as Record<string, unknown>)
      : record.driver_app && typeof record.driver_app === "object"
        ? (record.driver_app as Record<string, unknown>)
        : {};
  const mode = driverApp.assetAssignmentMode ?? driverApp.asset_assignment_mode;
  return isAssetAssignmentMode(mode) ? mode : "fixed_vehicle";
}

function trailerImplementModels(
  vehicle: Pick<Vehicle, "trailerId" | "trailerIds">,
  trailersById: Map<string, Trailer>,
) {
  return uniqueNonEmpty(
    vehicleTrailerIds(vehicle).map((id) => trailersById.get(id)?.implementModel),
  );
}

export function GestaoFrotaPage() {
  perfRender("fleet-management");
  const navigate = useNavigate();
  const {
    vehicles,
    drivers,
    trailers,
    senders,
    recipients,
    products,
    link,
    loadAll,
    setVehicleStatus,
    archiveFreight,
  } = useFleet();

  const [search, setSearch] = useState("");
  const [stageF, setStageF] = useState<string>("all");
  const [legacyStatusF, setLegacyStatusF] = useState<string>("all");
  const [implementModelF, setImplementModelF] = useState<string>("all");
  const [ufF, setUfF] = useState<string>("all");
  const [sitF, setSitF] = useState<Situacao>("all");
  const [viewMode, setViewMode] = useState<ViewMode>("pipeline");
  const [documentsByVehicle, setDocumentsByVehicle] = useState<Record<string, FreightDocuments>>(
    {},
  );
  const [freightDocuments, setFreightDocuments] = useState<FreightDocument[]>([]);
  const [createAttachments, setCreateAttachments] = useState<File[]>([]);
  const [finalCommandByVehicle, setFinalCommandByVehicle] = useState<Record<string, FinalCommand>>(
    {},
  );
  const [stageDrawerId, setStageDrawerId] = useState<FreightMacroStageId | null>(null);
  const [demandPanel, setDemandPanel] = useState<{ mode: DemandMode; id?: string } | null>(null);
  const [editStatusId, setEditStatusId] = useState<string | null>(null);
  const [editStatusValue, setEditStatusValue] = useState<VehicleStatus>("rota-carregar");
  const [createMode, setCreateMode] = useState<FreightCreateMode>("individual");
  const [form, setForm] = useState<FreightFormState>(EMPTY_FORM);
  const [groupForm, setGroupForm] = useState<GroupFreightFormState>(EMPTY_GROUP_FORM);
  const [longTripForm, setLongTripForm] = useState<LongTripFormState>(EMPTY_LONG_TRIP_FORM);
  const [intendedStageAfterCreation, setIntendedStageAfterCreation] =
    useState<FreightMacroStageId | null>(null);
  const [manualMove, setManualMove] = useState<{
    vehicle: Vehicle;
    targetMacroStage: FreightMacroStageId;
    initialTargetCode?: ManualTargetCode;
  } | null>(null);
  const [documentsNonce, setDocumentsNonce] = useState(0);
  const [closeFreightDemand, setCloseFreightDemand] = useState<FreightDemand | null>(null);
  const [closeFreightReason, setCloseFreightReason] = useState("finalizado_pela_expedicao");
  const [closingFreight, setClosingFreight] = useState(false);
  const [financialPartners, setFinancialPartners] = useState<BusinessPartner[]>([]);
  const [financialSettings, setFinancialSettings] = useState<FinancialIntegrationSettings | null>(
    null,
  );
  const [legacyPartnerLinks, setLegacyPartnerLinks] = useState<LegacyPartnerLink[]>([]);
  const [assetAssignmentMode, setAssetAssignmentMode] =
    useState<AssetAssignmentMode>("fixed_vehicle");
  const manualAssetAssignment = assetAssignmentMode === "manual_per_freight";

  // SmartFlow documental (docs/smartflow): sem o módulo, o quadro é o de sempre (decisão D2).
  const smartflow = useSmartflowBoard();
  const smartflowOn = smartflow.enabled;
  const smartflowStateOf = smartflow.stateOf;
  const boardProfile: FreightBoardProfile = smartflowOn ? "documentation" : "classic";
  const macroStages = freightMacroStagesFor(boardProfile);
  const documentationLabel = freightMacroStageById("AGUARDANDO_CTE", boardProfile).label;
  const routeSearch = useSearch({ from: "/gestao-frota" });
  const [storedSegment, setStoredSegment] = useState<FleetSegment>(readStoredSegment);
  const segment = parseFleetSegment(routeSearch.frota) ?? storedSegment;
  const changeSegment = useCallback(
    (next: FleetSegment) => {
      setStoredSegment(next);
      window.localStorage.setItem(FLEET_SEGMENT_STORAGE_KEY, next);
      void navigate({ to: "/gestao-frota", search: { frota: next }, replace: true });
    },
    [navigate],
  );

  const driversById = useMemo(
    () => new Map(drivers.map((driver) => [driver.id, driver])),
    [drivers],
  );
  const trailersById = useMemo(
    () => new Map(trailers.map((trailer) => [trailer.id, trailer])),
    [trailers],
  );
  const sendersById = useMemo(
    () => new Map(senders.map((sender) => [sender.id, sender])),
    [senders],
  );
  const recipientsById = useMemo(
    () => new Map(recipients.map((recipient) => [recipient.id, recipient])),
    [recipients],
  );
  const productsById = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products],
  );

  useEffect(() => {
    let cancelled = false;

    async function loadPaymentTermDefaults() {
      try {
        const access = await getFinancialAccess();
        const [partners, settings, links, tenantSettings] = await Promise.all([
          listFinancialPartners(),
          getFinancialIntegrationSettings(access.workspaceId),
          listLegacyPartnerLinks(),
          getWorkspaceTenantSettings(access.workspaceId),
        ]);
        if (cancelled) return;
        setFinancialPartners(partners);
        setFinancialSettings(settings);
        setLegacyPartnerLinks(links);
        setAssetAssignmentMode(readAssetAssignmentMode(tenantSettings));
      } catch (error) {
        if (!cancelled) {
          console.warn("[gestao-frota] payment term defaults unavailable", error);
          setFinancialPartners([]);
          setFinancialSettings(null);
          setLegacyPartnerLinks([]);
          setAssetAssignmentMode("fixed_vehicle");
        }
      }
    }

    void loadPaymentTermDefaults();
    return () => {
      cancelled = true;
    };
  }, []);

  const resolveSuggestedPaymentTerm = useCallback(
    (
      paymentType: FreightPaymentType | "",
      senderId: string,
      recipientId: string,
    ): number | null => {
      if (!paymentType) return financialSettings?.defaultReceivableDueDays ?? null;
      const legacyTable = paymentType === "CIF" ? "senders" : "recipients";
      const legacyId = paymentType === "CIF" ? senderId : recipientId;
      const link = legacyPartnerLinks.find(
        (item) => item.legacy_table === legacyTable && item.legacy_id === legacyId,
      );
      const partner = link
        ? financialPartners.find((item) => item.id === link.partner_id)
        : undefined;
      return (
        partner?.defaultReceivableDueDays ?? financialSettings?.defaultReceivableDueDays ?? null
      );
    },
    [financialPartners, financialSettings, legacyPartnerLinks],
  );

  const suggestedIndividualPaymentTerm = useMemo(
    () => resolveSuggestedPaymentTerm(form.freightPaymentType, form.senderId, form.recipientId),
    [form.freightPaymentType, form.senderId, form.recipientId, resolveSuggestedPaymentTerm],
  );
  const suggestedGroupPaymentTerm = useMemo(
    () =>
      resolveSuggestedPaymentTerm(
        groupForm.freightPaymentType,
        groupForm.senderId,
        groupForm.recipientId,
      ),
    [
      groupForm.freightPaymentType,
      groupForm.senderId,
      groupForm.recipientId,
      resolveSuggestedPaymentTerm,
    ],
  );

  useEffect(() => {
    if (form.paymentTermTouched || suggestedIndividualPaymentTerm === null) return;
    const value = String(suggestedIndividualPaymentTerm);
    if (form.paymentTermDays === value) return;
    setForm((current) =>
      current.paymentTermTouched ? current : { ...current, paymentTermDays: value },
    );
  }, [form.paymentTermDays, form.paymentTermTouched, suggestedIndividualPaymentTerm]);

  useEffect(() => {
    if (groupForm.paymentTermTouched || suggestedGroupPaymentTerm === null) return;
    const value = String(suggestedGroupPaymentTerm);
    if (groupForm.paymentTermDays === value) return;
    setGroupForm((current) =>
      current.paymentTermTouched ? current : { ...current, paymentTermDays: value },
    );
  }, [groupForm.paymentTermDays, groupForm.paymentTermTouched, suggestedGroupPaymentTerm]);
  const implementModelOptions = useMemo(
    () =>
      uniqueNonEmpty(trailers.map((trailer) => trailer.implementModel)).sort((a, b) =>
        a.localeCompare(b),
      ),
    [trailers],
  );
  const activeDriverIds = useMemo(() => {
    return new Set(
      vehicles
        .filter((vehicle) => {
          const stage = stageOfVehicle(vehicle);
          return vehicle.driverId && vehicle.currentFreightId && !isFinalFreightStage(stage);
        })
        .map((vehicle) => vehicle.driverId as string),
    );
  }, [vehicles]);
  const activeTrailerIds = useMemo(() => {
    const ids = new Set<string>();
    vehicles
      .filter((vehicle) => {
        const stage = stageOfVehicle(vehicle);
        return vehicle.currentFreightId && !isFinalFreightStage(stage);
      })
      .forEach((vehicle) => {
        vehicleTrailerIds(vehicle).forEach((id) => ids.add(id));
      });
    return ids;
  }, [vehicles]);

  useEffect(() => {
    let cancelled = false;
    const documentRefs = vehicles.map((vehicle) => ({
      vehicleId: vehicle.id,
      freightId: vehicle.currentFreightId,
    }));

    listFreightDocuments(documentRefs)
      .then((documents) => {
        if (cancelled) return;
        setFreightDocuments(documents);
        const grouped: Record<string, FreightDocuments> = {};
        for (const document of documents) {
          const key =
            document.kind === "nota_fiscal"
              ? "note"
              : document.kind === "cte" || document.kind === "cte_mdfe"
                ? "cte"
                : undefined;
          if (!key) continue;
          const previous = grouped[document.vehicleId]?.[key];
          const resentAfterRejection =
            key === "note" &&
            document.status === "em-conferencia" &&
            documents.some(
              (candidate) =>
                candidate.vehicleId === document.vehicleId &&
                candidate.kind === "nota_fiscal" &&
                candidate.status === "rejeitado" &&
                candidate.createdAt < document.createdAt,
            );

          if (previous?.uploadedAt && previous.uploadedAt > document.createdAt) continue;
          grouped[document.vehicleId] = {
            ...(grouped[document.vehicleId] ?? {}),
            [key]: {
              id: document.id,
              name: document.fileName,
              uploadedAt: document.createdAt,
              status:
                document.status === "em-conferencia"
                  ? "em-conferencia"
                  : document.status === "aprovado"
                    ? "aprovado"
                    : document.status === "rejeitado"
                      ? "rejeitado"
                      : "anexado",
              url: document.url,
              source: document.source,
              mimeType: document.mimeType,
              resentAfterRejection,
            },
          };
        }
        setDocumentsByVehicle(grouped);
      })
      .catch((error) => {
        console.error(error);
      });

    return () => {
      cancelled = true;
    };
  }, [vehicles, documentsNonce]);

  const demands = useMemo<FreightDemand[]>(() => {
    return vehicles
      .map((vehicle) => {
        const stage = freightStageById(stageOfVehicle(vehicle));
        const documents = documentsByVehicle[vehicle.id] ?? {};
        const macroStage = freightMacroStageById(
          macroStageOfVehicle(vehicle, boardProfile),
          boardProfile,
        );
        const driver = vehicle.driverId ? driversById.get(vehicle.driverId) : undefined;
        const linkedTrailer = vehicle.trailerId ? trailersById.get(vehicle.trailerId) : undefined;
        const implementModels = trailerImplementModels(vehicle, trailersById);
        const trailerLabel = vehicleTrailerLabel(vehicle, trailers, "");
        const linkedProduct = vehicle.productId ? productsById.get(vehicle.productId) : undefined;
        const smartflowRaw = smartflowOn ? smartflowStateOf(vehicle.currentFreightId) : undefined;
        const smartflowState = smartflowRaw?.legacyFlow ? undefined : smartflowRaw;
        const docInfo =
          smartflowState && macroStage.id === "AGUARDANDO_CTE"
            ? docStatusInfo(smartflowState.docStatus)
            : null;
        return {
          ...vehicle,
          code: formatFreightCode(vehicle),
          stage,
          macroStage,
          microStatus: docInfo
            ? microStatusFromDoc(docInfo)
            : microStatusOf(
                stage.id,
                documents,
                vehicle.status,
                vehicle.situation,
                finalCommandByVehicle[vehicle.id],
              ),
          driver,
          trailer: linkedTrailer,
          trailerLabel,
          implementModels,
          implementModelLabel: implementModels.join(" + "),
          sender: vehicle.senderId ? sendersById.get(vehicle.senderId) : undefined,
          recipient: vehicle.recipientId ? recipientsById.get(vehicle.recipientId) : undefined,
          product: linkedProduct,
          documents,
          situacao: situacaoOf(vehicle.situation, vehicle.status, !!driver),
          fleetType: smartflowOn
            ? resolveFleetType(smartflowState, {
                vehicle: vehicle.ownership,
                driver: driver?.ownership,
                trailers: vehicleTrailerIds(vehicle).map((id) => trailersById.get(id)?.ownership),
              })
            : undefined,
          smartflow: smartflowState,
          smartflowLegacy: smartflowRaw?.legacyFlow === true,
        };
      })
      .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
  }, [
    vehicles,
    driversById,
    trailersById,
    trailers,
    sendersById,
    recipientsById,
    productsById,
    documentsByVehicle,
    finalCommandByVehicle,
    boardProfile,
    smartflowOn,
    smartflowStateOf,
  ]);

  const availableDriverResources = useMemo<AvailableDriverResource[]>(() => {
    return vehicles
      .filter((vehicle) => isVehicleAvailableForFreightMode(vehicle, assetAssignmentMode))
      .map((vehicle) => {
        const driver = vehicle.driverId ? driversById.get(vehicle.driverId) : undefined;
        const linkedTrailer = vehicle.trailerId ? trailersById.get(vehicle.trailerId) : undefined;
        const trailerLabel = vehicleTrailerLabel(vehicle, trailers, "");
        const implementModels = trailerImplementModels(vehicle, trailersById);
        const implementModel = linkedTrailer?.implementModel?.trim() || "";
        return {
          id: vehicle.id,
          driver,
          vehicle,
          trailer: linkedTrailer,
          trailerLabel,
          implementModels,
          implementModelLabel: implementModels.join(" + "),
          implementModel,
          cityLabel: `${vehicle.city}/${vehicle.state}`,
          // Sem frete ainda: a composição do veículo diz em qual Kanban ele aparece.
          fleetType: resolveFleetType(null, {
            vehicle: vehicle.ownership,
            driver: driver?.ownership,
            trailers: vehicleTrailerIds(vehicle).map((id) => trailersById.get(id)?.ownership),
          }),
        };
      })
      .filter((resource) => {
        const q = search.trim().toLowerCase();
        if (stageF !== "all" && stageF !== "DISPONIVEIS") return false;
        if (q) {
          const haystack = [
            resource.driver?.name,
            resource.driver?.cnh,
            resource.vehicle.plate,
            resource.vehicle.city,
            resource.vehicle.state,
            resource.trailerLabel,
            resource.implementModelLabel,
            resource.trailer?.implementModel,
          ]
            .filter(Boolean)
            .join(" ")
            .toLowerCase();
          if (!haystack.includes(q)) return false;
        }
        if (implementModelF !== "all" && !resource.implementModels.includes(implementModelF)) {
          return false;
        }
        if (ufF !== "all" && resource.vehicle.state !== ufF) return false;
        if (sitF !== "all" && sitF !== "parado") return false;
        return true;
      })
      .sort((a, b) => a.vehicle.plate.localeCompare(b.vehicle.plate));
  }, [
    vehicles,
    driversById,
    trailersById,
    trailers,
    search,
    stageF,
    implementModelF,
    ufF,
    sitF,
    assetAssignmentMode,
  ]);

  // Busca e filtros, antes do segmento: a contagem das abas e o aviso de "outro segmento" usam isto.
  const matchingDemands = useMemo(() => {
    return demands.filter((demand) => {
      const q = search.trim().toLowerCase();
      if (q) {
        const haystack = [
          demand.code,
          demand.plate,
          demand.driver?.name,
          demand.city,
          demand.state,
          demand.sender?.name,
          demand.sender?.city,
          demand.recipient?.name,
          demand.recipient?.city,
          demand.product?.name,
          demand.trailerLabel,
          demand.implementModelLabel,
          demand.trailer?.implementModel,
          macroStageReachedDocumentation(demand.macroStage.id)
            ? smartflowSearchText(demand.smartflow)
            : "",
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      if (stageF !== "all" && demand.macroStage.id !== stageF) return false;
      if (legacyStatusF !== "all" && demand.status !== legacyStatusF) return false;
      if (implementModelF !== "all" && !demand.implementModels.includes(implementModelF)) {
        return false;
      }
      if (ufF !== "all" && demand.state !== ufF) return false;
      if (sitF !== "all" && demand.situacao !== sitF) return false;
      return true;
    });
  }, [demands, search, stageF, legacyStatusF, implementModelF, ufF, sitF]);

  // Frota própria e Terceiros nunca se misturam no quadro (demanda 01).
  const filteredDemands = useMemo(
    () =>
      smartflowOn
        ? matchingDemands.filter(
            (demand) => demand.fleetType && belongsToSegment(demand.fleetType, segment),
          )
        : matchingDemands,
    [matchingDemands, smartflowOn, segment],
  );
  const boardAvailableResources = useMemo(
    () =>
      smartflowOn
        ? availableDriverResources.filter((resource) =>
            belongsToSegment(resource.fleetType, segment),
          )
        : availableDriverResources,
    [availableDriverResources, smartflowOn, segment],
  );
  const segmentCounts = useMemo(() => {
    const demandsOnBoard =
      viewMode === "pipeline"
        ? matchingDemands.filter((demand) => demand.macroStage.id !== "DISPONIVEIS")
        : matchingDemands;
    const freights = countBySegment(demandsOnBoard, (demand) => demand.fleetType ?? "propria");
    if (viewMode !== "pipeline") return freights;
    const available = countBySegment(availableDriverResources, (resource) => resource.fleetType);
    return {
      propria: freights.propria + available.propria,
      terceiros: freights.terceiros + available.terceiros,
    };
  }, [matchingDemands, availableDriverResources, viewMode]);
  const otherSegment = FLEET_SEGMENTS.find((option) => option.id !== segment) ?? FLEET_SEGMENTS[0];
  const hasActiveFilters =
    !!search.trim() ||
    stageF !== "all" ||
    legacyStatusF !== "all" ||
    implementModelF !== "all" ||
    ufF !== "all" ||
    sitF !== "all";

  const countsByStage = useMemo(() => {
    return macroStages.reduce(
      (acc, stage) => {
        acc[stage.id] =
          stage.id === "DISPONIVEIS"
            ? boardAvailableResources.length
            : filteredDemands.filter((demand) => demand.macroStage.id === stage.id).length;
        return acc;
      },
      {} as Record<FreightMacroStageId, number>,
    );
  }, [filteredDemands, boardAvailableResources.length, macroStages]);

  const selectedDemand = demandPanel?.id
    ? (demands.find((demand) => demand.id === demandPanel.id) ?? null)
    : null;
  const stageDrawer = stageDrawerId ? freightMacroStageById(stageDrawerId, boardProfile) : null;
  const stageDrawerDemands = stageDrawerId
    ? filteredDemands.filter((demand) => demand.macroStage.id === stageDrawerId)
    : [];
  const stageDrawerCount =
    stageDrawerId === "DISPONIVEIS" ? boardAvailableResources.length : stageDrawerDemands.length;
  const editing = vehicles.find((vehicle) => vehicle.id === editStatusId) || null;
  const situacaoOptions = viewMode === "pipeline" ? PIPELINE_SITUACOES : TABLE_SITUACOES;

  const clearFilters = () => {
    setSearch("");
    setStageF("all");
    setLegacyStatusF("all");
    setImplementModelF("all");
    setUfF("all");
    setSitF("all");
  };

  useEffect(() => {
    if (viewMode === "pipeline" && !PIPELINE_SITUACOES.includes(sitF as Exclude<Situacao, "all">)) {
      setSitF("all");
    }
  }, [sitF, viewMode]);

  const formWithVehicleDefaults = useCallback(
    (seed?: Partial<FreightFormState>): FreightFormState => {
      const vehicle = seed?.vehicleId ? vehicles.find((item) => item.id === seed.vehicleId) : null;
      const linkedDriver =
        !manualAssetAssignment && vehicle?.driverId
          ? drivers.find((item) => item.id === vehicle.driverId)
          : undefined;
      const linkedTrailer =
        !manualAssetAssignment && vehicle?.trailerId
          ? trailers.find((item) => item.id === vehicle.trailerId)
          : undefined;

      return {
        ...EMPTY_FORM,
        ...seed,
        driverId: seed?.driverId ?? linkedDriver?.id ?? "",
        trailerId: seed?.trailerId ?? linkedTrailer?.id ?? "",
      };
    },
    [drivers, manualAssetAssignment, trailers, vehicles],
  );

  const openCreate = useCallback(
    (seed?: Partial<FreightFormState>) => {
      const nextForm = formWithVehicleDefaults(seed);
      setCreateMode("individual");
      setForm(nextForm);
      setGroupForm({
        ...EMPTY_GROUP_FORM,
        senderId: seed?.senderId ?? "",
        recipientId: seed?.recipientId ?? "",
        productId: seed?.productId ?? "",
        freightValue: seed?.freightValue ?? "",
        freightTonPrice: seed?.freightTonPrice ?? "",
        freightPricingMode: seed?.freightPricingMode ?? "fixed",
        freightPaymentType: seed?.freightPaymentType ?? "",
        paymentTermDays: seed?.paymentTermDays ?? "",
        paymentTermTouched: seed?.paymentTermTouched ?? false,
        observations: seed?.observations ?? "",
        vehicleIds: seed?.vehicleId ? [seed.vehicleId] : [],
      });
      setLongTripForm({
        vehicleId: seed?.vehicleId ?? "",
        driverId: seed?.driverId ?? "",
        segments: [
          {
            ...EMPTY_FORM,
            trailerId: seed?.trailerId ?? "",
            senderId: seed?.senderId ?? "",
            recipientId: seed?.recipientId ?? "",
            productId: seed?.productId ?? "",
            freightValue: seed?.freightValue ?? "",
            freightTonPrice: seed?.freightTonPrice ?? "",
            freightPricingMode: seed?.freightPricingMode ?? "fixed",
            freightPaymentType: seed?.freightPaymentType ?? "",
            paymentTermDays: seed?.paymentTermDays ?? "",
            paymentTermTouched: seed?.paymentTermTouched ?? false,
            observations: seed?.observations ?? "",
          },
        ],
      });
      setDemandPanel({ mode: "create" });
    },
    [formWithVehicleDefaults],
  );

  const openLongTripCreate = useCallback(
    (seed?: Partial<FreightFormState>) => {
      openCreate(seed);
      setCreateMode("long-trip");
    },
    [openCreate],
  );

  const openDemand = (id: string) => {
    setDemandPanel({ mode: "detail", id });
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    const raw = window.sessionStorage.getItem("central:new-freight-seed");
    if (!raw) return;

    window.sessionStorage.removeItem("central:new-freight-seed");
    try {
      const seed = JSON.parse(raw) as Partial<FreightFormState>;
      openCreate({
        vehicleId: seed.vehicleId ?? "",
        driverId: seed.driverId ?? "",
      });
    } catch {
      openCreate();
    }
  }, [openCreate]);

  const closeDemandPanel = (preserveIntendedStage = false) => {
    setDemandPanel(null);
    setCreateAttachments([]);
    setCreateMode("individual");
    setForm(EMPTY_FORM);
    setGroupForm(EMPTY_GROUP_FORM);
    setLongTripForm(EMPTY_LONG_TRIP_FORM);
    if (!preserveIntendedStage) setIntendedStageAfterCreation(null);
  };

  const startFreightFromAvailable = async (
    resource: AvailableDriverResource,
    targetMacroStageId: FreightMacroStageId,
  ) => {
    if (targetMacroStageId === "DISPONIVEIS") return;
    setIntendedStageAfterCreation(targetMacroStageId);
    openCreate({
      vehicleId: resource.vehicle.id,
      driverId: resource.driver?.id ?? "",
      trailerId: resource.trailer?.id ?? resource.vehicle.trailerId ?? "",
    });
  };

  const moveDemandToMacroStage = async (
    demand: FreightDemand,
    targetMacroStageId: FreightMacroStageId,
  ) => {
    if (targetMacroStageId === demand.macroStage.id) return;
    if (targetMacroStageId === "DISPONIVEIS") {
      setCloseFreightReason("finalizado_pela_expedicao");
      setCloseFreightDemand(demand);
      return;
    }

    setManualMove({ vehicle: demand, targetMacroStage: targetMacroStageId });
  };

  // Passos do motorista (aceite, chegadas, carregamento, confirmação do CT-e, descarga) registrados
  // pela Central quando o motorista não usa o app: sempre pela movimentação auditada, que exige os
  // mesmos documentos do app.
  const registerDriverStep = async (demand: FreightDemand) => {
    const target = nextDriverStepTarget(demand);
    if (!target) return;
    setManualMove({
      vehicle: demand,
      targetMacroStage: manualTargetMacroStage(target, boardProfile),
      initialTargetCode: target.code,
    });
  };

  // Ações da própria expedição (nota anexada, nota aprovada).
  const advanceDemand = async (demand: FreightDemand, explicitNext?: FreightStageId) => {
    const result = await advanceFreightStageOperation({
      demand,
      explicitNext,
      setVehicleStatus,
      onResetFinalCommand: (vehicleId) =>
        setFinalCommandByVehicle((current) => {
          const nextCommands = { ...current };
          delete nextCommands[vehicleId];
          return nextCommands;
        }),
    });
    if (!result.ok && result.reason === "missing-note") {
      toast.error("Nota obrigatoria", {
        description: `Anexe ou receba a nota para mover o frete para ${
          smartflowOn ? documentationLabel : "Aguardando Ct-e/Mdf-e"
        }.`,
      });
      return;
    }
    if (!result.ok && result.reason === "missing-cte") {
      toast.error("CTE obrigatorio", {
        description: "Anexe o CTE para deixar o frete aguardando confirmacao do motorista.",
      });
      return;
    }
    if (!result.ok) return;
    toast.success("Etapa atualizada", {
      description: `${demand.code} → ${result.nextStage.label}`,
    });
  };

  const setFinalCommand = async (demand: FreightDemand, command: FinalCommand) => {
    setFinalCommandByVehicle((current) => ({ ...current, [demand.id]: command }));
    const result = await applyFinalFreightCommand({
      command,
      demand,
      setVehicleStatus,
      archiveFreight,
    });
    if (result.action === "create-next-freight") {
      openCreate({
        vehicleId: result.seed.vehicleId,
        driverId: result.seed.driverId,
        trailerId: result.seed.trailerId,
      });
    }
    toast.success(
      command === "RETORNO_SOLICITADO" ? "Retorno solicitado" : "Pronto para novo frete",
      { description: demand.code },
    );
  };

  const handleDocument = async (demand: FreightDemand, kind: DocumentKind, file: File) => {
    // A expedição confere a nota e só então libera o CT-e/MDF-e (guia de módulos, etapa a etapa).
    if (kind === "cte" && !isNoteApproved(demand)) {
      toast.error("Aprove a nota fiscal antes de anexar o CT-e/MDF-e.");
      return;
    }
    const uploaded = await uploadFreightDocument({
      vehicleId: demand.id,
      freightId: demand.currentFreightId,
      driverId: demand.driver?.id,
      kind: kind === "note" ? "nota_fiscal" : "cte_mdfe",
      file,
      source: "gestao_central",
      status: kind === "note" ? "em-conferencia" : "anexado",
    });

    const document: LocalDocument = {
      id: uploaded.id,
      name: uploaded.fileName,
      uploadedAt: uploaded.createdAt,
      status: kind === "note" ? "em-conferencia" : "anexado",
      url: uploaded.url,
      source: uploaded.source,
    };

    setDocumentsByVehicle((current) => ({
      ...current,
      [demand.id]: {
        ...(current[demand.id] ?? {}),
        [kind]: document,
      },
    }));

    if (kind === "note") {
      await advanceDemand(demand, "NOTA_EM_CONFERENCIA");
      toast.success("Nota anexada para conferência");
      return;
    }

    await setVehicleStatus(
      demand.id,
      "aguardando-confirmacao",
      "CTE_GERADA_AG_CONFIRMACAO_MOTORISTA",
    );
    closeDemandPanel();
    toast.success("CTE anexado e enviado para confirmação");
  };

  const approveNote = async (demand: FreightDemand) => {
    if (!demand.documents.note?.id) {
      toast.error("Não há nota fiscal anexada a este frete para aprovar.");
      return;
    }
    await updateFreightDocumentStatus(demand.documents.note.id, "aprovado");
    setDocumentsNonce((current) => current + 1);
    setDocumentsByVehicle((current) => ({
      ...current,
      [demand.id]: {
        ...(current[demand.id] ?? {}),
        note: current[demand.id]?.note
          ? { ...current[demand.id]!.note!, status: "aprovado" }
          : {
              name: "Nota fiscal",
              uploadedAt: new Date().toISOString(),
              status: "aprovado",
            },
      },
    }));
    // A nota enviada pelo app já deixa o frete em "aguardando CT-e"; aí só o documento muda.
    if (demand.stage.id === "NOTA_APROVADA_AG_CTE") {
      toast.success("Nota aprovada", {
        description: "Anexe o CT-e/MDF-e para liberar o motorista.",
      });
      return;
    }
    await advanceDemand(demand, "NOTA_APROVADA_AG_CTE");
  };

  const rejectNote = async (demand: FreightDemand) => {
    if (!demand.documents.note?.id) return;

    await updateFreightDocumentStatus(demand.documents.note.id, "rejeitado");
    setDocumentsNonce((current) => current + 1);
    // Mantém a etapa que o app do motorista usa para o reenvio da foto.
    await setVehicleStatus(demand.id, "aguardando-cte", "NOTA_APROVADA_AG_CTE");
    await recordFleetEvent({
      vehicleId: demand.id,
      freightId: demand.currentFreightId ?? null,
      status: "aguardando-cte",
      freightStage: "NOTA_APROVADA_AG_CTE",
      city: demand.city,
      state: demand.state,
      source: "Operador",
      description: "Expedição não conseguiu ler a nota fiscal. Solicitar nova foto.",
      eventType: "nota_fiscal_rejeitada",
      actionOrigin: "gestao_central",
      metadata: { noteDocumentId: demand.documents.note.id },
    });

    setDocumentsByVehicle((current) => ({
      ...current,
      [demand.id]: {
        ...(current[demand.id] ?? {}),
        note: current[demand.id]?.note
          ? { ...current[demand.id]!.note!, status: "rejeitado", resentAfterRejection: false }
          : undefined,
      },
    }));

    toast.success("Nota reprovada", {
      description: "O motorista foi avisado para reenviar uma foto melhor.",
    });
  };

  const uploadCreateAttachments = async (
    targets: Array<{ vehicleId: string; freightId?: string; files: File[] }>,
  ) => {
    const total = targets.reduce((sum, target) => sum + target.files.length, 0);
    if (total === 0) return;
    let failed = 0;
    for (const { vehicleId, freightId, files } of targets) {
      for (const file of files) {
        try {
          await uploadFreightDocument({
            vehicleId,
            freightId,
            kind: "anexo_frete",
            file,
            source: "gestao_central",
            status: "anexado",
          });
        } catch (error) {
          failed += 1;
          console.error("[gestao-frota] falha ao anexar arquivo do frete", {
            vehicleId,
            fileName: file.name,
            error,
          });
        }
      }
    }
    if (failed > 0) {
      toast.error("Alguns anexos não foram enviados", {
        description: `${total - failed} de ${total} arquivo(s) foram para os documentos do motorista.`,
      });
    } else {
      toast.success("Anexos enviados ao motorista", {
        description: `${total} arquivo(s) disponível(is) em Docs no app motorista.`,
      });
    }
  };

  const createFreight = async () => {
    const vehicle = vehicles.find((item) => item.id === form.vehicleId);
    const driver = drivers.find((item) => item.id === form.driverId);
    if (!vehicle || !driver || !form.senderId || !form.recipientId || !form.productId) {
      toast.error("Preencha os campos obrigatórios para criar o frete.");
      return;
    }
    if (!form.freightPaymentType) {
      toast.error("Selecione se o frete é CIF ou FOB.");
      return;
    }
    if (form.freightPricingMode === "per_ton" && !parseFreightValue(form.freightTonPrice)) {
      toast.error("Informe o valor da tonelada.");
      return;
    }
    if (form.freightPricingMode === "fixed" && !parseFreightValue(form.freightValue)) {
      toast.error("Informe o valor do frete.");
      return;
    }
    if (
      !isDriverAvailableForFreightMode(driver, form.vehicleId, activeDriverIds, assetAssignmentMode)
    ) {
      toast.error("Motorista indisponível para novo frete.");
      return;
    }
    if (manualAssetAssignment && !form.trailerId) {
      toast.error("Selecione a caçamba deste frete.");
      return;
    }
    if (manualAssetAssignment && form.trailerId && activeTrailerIds.has(form.trailerId)) {
      toast.error("Caçamba indisponível para novo frete.");
      return;
    }
    if (!isVehicleAvailableForFreightMode(vehicle, assetAssignmentMode)) {
      toast.error("Veículo indisponível para operação.");
      return;
    }

    const selectedVehicle = vehicles.find((vehicle) => vehicle.id === form.vehicleId);
    const trailerIds =
      manualAssetAssignment && form.trailerId
        ? [form.trailerId]
        : selectedVehicle?.trailerIds?.[0] === form.trailerId
          ? selectedVehicle.trailerIds
          : undefined;
    try {
      await createFreightOperation({
        vehicleId: form.vehicleId,
        driverId: form.driverId,
        trailerId: form.trailerId || undefined,
        trailerIds,
        senderId: form.senderId,
        recipientId: form.recipientId,
        productId: form.productId,
        freightValue:
          form.freightPricingMode === "fixed" ? parseFreightValue(form.freightValue) : undefined,
        freightPricingMode: form.freightPricingMode,
        freightTonPrice:
          form.freightPricingMode === "per_ton"
            ? parseFreightValue(form.freightTonPrice)
            : undefined,
        freightPaymentType: form.freightPaymentType,
        paymentTermDays: parsePaymentTermDays(form.paymentTermDays),
        link,
        setVehicleStatus,
      });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível criar o frete.");
      return;
    }
    toast.success("Frete criado", { description: `${vehicle.plate} · ${driver.name}` });
    const attachments = createAttachments;
    const intendedStage = intendedStageAfterCreation;
    closeDemandPanel(true);
    setIntendedStageAfterCreation(null);
    await uploadCreateAttachments([{ vehicleId: vehicle.id, files: attachments }]);

    if (intendedStage && intendedStage !== "INDO_CARREGAR") {
      await loadAll({ force: true, silent: true });
      const updatedVehicle = useFleet
        .getState()
        .vehicles.find((candidate) => candidate.id === vehicle.id);
      if (updatedVehicle?.currentFreightId) {
        setManualMove({ vehicle: updatedVehicle, targetMacroStage: intendedStage });
      }
    }
  };

  const createGroupFreight = async () => {
    if (!groupForm.senderId || !groupForm.recipientId || !groupForm.productId) {
      toast.error("Preencha origem, destino e produto para criar o frete em grupo.");
      return;
    }
    if (!groupForm.freightPaymentType) {
      toast.error("Selecione se o frete em grupo é CIF ou FOB.");
      return;
    }
    if (
      groupForm.freightPricingMode === "per_ton" &&
      !parseFreightValue(groupForm.freightTonPrice)
    ) {
      toast.error("Informe o valor da tonelada do frete em grupo.");
      return;
    }
    if (groupForm.freightPricingMode === "fixed" && !parseFreightValue(groupForm.freightValue)) {
      toast.error("Informe o valor do frete em grupo.");
      return;
    }
    if (groupForm.vehicleIds.length === 0) {
      toast.error("Selecione pelo menos um caminhão para o frete em grupo.");
      return;
    }

    const selectedResources = groupForm.vehicleIds
      .map((vehicleId) =>
        availableDriverResources.find((resource) => resource.vehicle.id === vehicleId),
      )
      .filter((resource): resource is AvailableDriverResource => Boolean(resource));

    if (selectedResources.length !== groupForm.vehicleIds.length) {
      toast.error("Um ou mais caminhões selecionados não estão mais disponíveis.");
      return;
    }

    const missingDriver = selectedResources.find((resource) => !resource.driver);
    if (missingDriver) {
      toast.error("Todos os caminhões do grupo precisam ter motorista vinculado.", {
        description: missingDriver.vehicle.plate,
      });
      return;
    }

    // Cada caminhão recebe o próprio frete. Uma falha não desfaz os já criados: o resultado
    // parcial é informado com a placa e o motivo.
    const created: AvailableDriverResource[] = [];
    const failures: string[] = [];
    for (const resource of selectedResources) {
      try {
        await createFreightOperation({
          vehicleId: resource.vehicle.id,
          driverId: resource.driver!.id,
          trailerId: resource.vehicle.trailerId || undefined,
          trailerIds: resource.vehicle.trailerIds,
          senderId: groupForm.senderId,
          recipientId: groupForm.recipientId,
          productId: groupForm.productId,
          freightValue:
            groupForm.freightPricingMode === "fixed"
              ? parseFreightValue(groupForm.freightValue)
              : undefined,
          freightPricingMode: groupForm.freightPricingMode,
          freightTonPrice:
            groupForm.freightPricingMode === "per_ton"
              ? parseFreightValue(groupForm.freightTonPrice)
              : undefined,
          freightPaymentType: groupForm.freightPaymentType,
          paymentTermDays: parsePaymentTermDays(groupForm.paymentTermDays),
          link,
          setVehicleStatus,
        });
        created.push(resource);
      } catch (error) {
        failures.push(
          `${resource.vehicle.plate}: ${error instanceof Error ? error.message : "falha ao criar"}`,
        );
      }
    }

    if (created.length === 0) {
      toast.error("Nenhum frete do grupo foi criado.", { description: failures.join(" · ") });
      return;
    }
    if (failures.length > 0) {
      toast.warning(`${created.length} de ${selectedResources.length} fretes criados.`, {
        description: `Não criados: ${failures.join(" · ")}`,
      });
    } else {
      toast.success("Frete em grupo criado", {
        description: `${created.length} caminhões, cada um com o próprio frete.`,
      });
    }
    const attachments = createAttachments;
    closeDemandPanel();
    await uploadCreateAttachments(
      created.map((resource) => ({ vehicleId: resource.vehicle.id, files: attachments })),
    );
  };

  const createLongTripFreights = async () => {
    const vehicle = vehicles.find((item) => item.id === longTripForm.vehicleId);
    const driver = drivers.find((item) => item.id === longTripForm.driverId);
    if (!vehicle || !driver) {
      toast.error("Selecione trator e motorista para o tiro longo.");
      return;
    }

    const segments = longTripForm.segments.filter(
      (segment) => segment.senderId || segment.recipientId || segment.productId,
    );
    if (segments.length === 0) {
      toast.error("Adicione pelo menos um frete ao tiro longo.");
      return;
    }

    const invalidSegmentIndex = segments.findIndex((segment) => {
      const fixedValue = parseFreightValue(segment.freightValue);
      const tonPrice = parseFreightValue(segment.freightTonPrice);
      return (
        !segment.senderId ||
        !segment.recipientId ||
        !segment.productId ||
        !segment.trailerId ||
        !segment.freightPaymentType ||
        (segment.freightPricingMode === "fixed" && !fixedValue) ||
        (segment.freightPricingMode === "per_ton" && !tonPrice)
      );
    });
    if (invalidSegmentIndex >= 0) {
      toast.error(`Complete os dados do frete ${invalidSegmentIndex + 1} do tiro longo.`);
      return;
    }

    try {
      const result = await createLongTripFreightsOperation({
        vehicleId: vehicle.id,
        driverId: driver.id,
        segments: segments.map((segment) => ({
          trailerId: segment.trailerId,
          senderId: segment.senderId,
          recipientId: segment.recipientId,
          productId: segment.productId,
          freightValue:
            segment.freightPricingMode === "fixed"
              ? parseFreightValue(segment.freightValue)
              : undefined,
          freightPricingMode: segment.freightPricingMode,
          freightTonPrice:
            segment.freightPricingMode === "per_ton"
              ? parseFreightValue(segment.freightTonPrice)
              : undefined,
          freightPaymentType: segment.freightPaymentType as FreightPaymentType,
          paymentTermDays: parsePaymentTermDays(segment.paymentTermDays),
          observations: segment.observations,
        })),
      });
      toast.success(result.startedNow ? "Tiro longo criado" : "Fretes adicionados ao tiro longo", {
        description: `${result.segmentCount ?? segments.length} frete(s) na rota de ${driver.name}.`,
      });
      closeDemandPanel();
      const createdFreightIds = result.createdFreightIds ?? [];
      const segmentsWithFiles = segments.filter((segment) => segment.attachments?.length);
      if (segmentsWithFiles.length > 0) {
        if (createdFreightIds.length === segments.length) {
          await uploadCreateAttachments(
            segments.map((segment, index) => ({
              vehicleId: vehicle.id,
              freightId: createdFreightIds[index],
              files: segment.attachments ?? [],
            })),
          );
        } else {
          toast.error("Anexos do tiro longo não enviados", {
            description: "Não foi possível identificar os fretes criados. Anexe pelo detalhe.",
          });
        }
      }
      await loadAll({ force: true, silent: true });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível criar o tiro longo.");
    }
  };

  const confirmCloseFreight = async () => {
    if (!closeFreightDemand) return;
    try {
      setClosingFreight(true);
      await archiveFreight(closeFreightDemand.id, closeFreightReason);
      toast.success("Frete arquivado", {
        description: `${closeFreightDemand.plate} voltou para Disponíveis.`,
      });
      setCloseFreightDemand(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Não foi possível arquivar o frete.");
    } finally {
      setClosingFreight(false);
    }
  };

  // SmartFlow: CIOT valendo no frete que vai ser arquivado (demanda 28).
  const closeFreightCiotWarning = ciotArchiveWarning(
    closeFreightDemand?.smartflow?.docSummary.ciot,
    closeFreightReason,
  );
  // SmartFlow: MDF-e aberto no frete que vai ser arquivado (demanda 36).
  const closeFreightMdfeWarning = mdfeArchiveWarning(
    closeFreightDemand?.smartflow?.docSummary.mdfe,
    closeFreightReason,
  );

  const totals = {
    active: filteredDemands.filter((demand) => demand.macroStage.id !== "ROTA_FINALIZADA").length,
    available: countsByStage.DISPONIVEIS,
    loading: countsByStage.INDO_CARREGAR,
    cte: countsByStage.AGUARDANDO_CTE,
    delivery: countsByStage.EM_ROTA_ENTREGA,
    done: countsByStage.ROTA_FINALIZADA,
  };

  return (
    <div className="space-y-4 px-3 pb-4 md:px-0">
      <PageHeader
        title="Central de Fretes"
        subtitle="Demandas por etapa operacional, com documentos e avanço de rota"
        actions={
          <>
            {smartflowOn && (
              <FleetSegmentTabs value={segment} counts={segmentCounts} onChange={changeSegment} />
            )}
            <ViewToggle value={viewMode} onChange={setViewMode} />
            <Button onClick={() => openCreate()} className="h-10 gap-2">
              <Truck className="size-4" />
              Criar frete
            </Button>
          </>
        }
        className="mx-0 mt-3 md:mt-0"
      />

      <Metrics totals={totals} documentationLabel={smartflowOn ? documentationLabel : undefined} />

      <section className="premium-card p-4">
        <div className="mb-3 flex flex-col gap-1 md:flex-row md:items-end md:justify-between">
          <div>
            <div className="label-tiny">Filtros da esteira</div>
            <h2 className="mt-1 text-[15px] font-extrabold text-foreground">
              Localize por placa, motorista, origem, destino, UF ou código
            </h2>
          </div>
          <button
            type="button"
            onClick={clearFilters}
            className="inline-flex items-center gap-1.5 self-start rounded-2xl px-2 py-1.5 text-[12px] font-bold text-muted-foreground transition hover:bg-accent hover:text-foreground md:self-auto"
          >
            <FilterX className="size-3.5" />
            Limpar filtros
          </button>
        </div>

        <div className="grid gap-3 xl:grid-cols-[minmax(240px,1.4fr)_minmax(170px,1fr)_minmax(170px,1fr)_minmax(170px,1fr)_100px_minmax(150px,1fr)]">
          <div className="field-shell flex h-10 items-center gap-2 px-3">
            <Search className="size-4 shrink-0 text-primary" />
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Buscar por frete, placa, motorista, cidade..."
              className="h-auto border-0 bg-transparent p-0 shadow-none focus-visible:ring-0"
            />
          </div>

          <Select value={stageF} onValueChange={setStageF}>
            <SelectTrigger className="h-10 text-[12.5px]">
              <SelectValue placeholder="Etapa" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas as etapas</SelectItem>
              {macroStages.map((stage) => (
                <SelectItem key={stage.id} value={stage.id}>
                  {stage.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={legacyStatusF} onValueChange={setLegacyStatusF}>
            <SelectTrigger className="h-10 text-[12.5px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos os status</SelectItem>
              {ALL_STATUSES.map((status) => (
                <SelectItem key={status} value={status}>
                  {VEHICLE_STATUS_LABEL[status]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={implementModelF} onValueChange={setImplementModelF}>
            <SelectTrigger className="h-10 text-[12.5px]">
              <SelectValue placeholder="Modelo implemento" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todos os modelos</SelectItem>
              {implementModelOptions.map((model) => (
                <SelectItem key={model} value={model}>
                  {model}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={ufF} onValueChange={setUfF}>
            <SelectTrigger className="h-10 text-[12.5px]">
              <SelectValue placeholder="UF" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas UFs</SelectItem>
              {UFS.map((uf) => (
                <SelectItem key={uf} value={uf}>
                  {uf}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select value={sitF} onValueChange={(value) => setSitF(value as Situacao)}>
            <SelectTrigger className="h-10 text-[12.5px]">
              <SelectValue placeholder="Situação" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas situações</SelectItem>
              {situacaoOptions.includes("operacao") && (
                <SelectItem value="operacao">Em rota</SelectItem>
              )}
              {situacaoOptions.includes("parado") && <SelectItem value="parado">Parado</SelectItem>}
              {situacaoOptions.includes("quebrado") && (
                <SelectItem value="quebrado">Quebrado</SelectItem>
              )}
              {situacaoOptions.includes("manutencao") && (
                <SelectItem value="manutencao">Manutenção</SelectItem>
              )}
              {situacaoOptions.includes("sem-vinculo") && (
                <SelectItem value="sem-vinculo">Sem vínculo</SelectItem>
              )}
            </SelectContent>
          </Select>
        </div>
        {smartflowOn && hasActiveFilters && segmentCounts[otherSegment.id] > 0 && (
          <div
            data-smartflow-other-segment={otherSegment.id}
            className="mt-3 flex flex-col gap-2 rounded-2xl border border-primary/20 bg-primary/5 px-3 py-2 text-[12px] text-muted-foreground sm:flex-row sm:items-center sm:justify-between"
          >
            <span>
              {segmentCounts[otherSegment.id] === 1
                ? `1 resultado com estes filtros está em ${otherSegment.label}.`
                : `${segmentCounts[otherSegment.id]} resultados com estes filtros estão em ${otherSegment.label}.`}
            </span>
            <Button
              variant="outline"
              size="sm"
              className="self-start sm:self-auto"
              onClick={() => changeSegment(otherSegment.id)}
            >
              Ver {otherSegment.label}
            </Button>
          </div>
        )}
      </section>

      {viewMode === "pipeline" ? (
        <FreightPipeline
          stages={macroStages}
          availableDrivers={boardAvailableResources}
          demands={filteredDemands}
          countsByStage={countsByStage}
          onOpenDemand={openDemand}
          onOpenStatus={(demand) => {
            setEditStatusValue(demand.status);
            setEditStatusId(demand.id);
          }}
          onAssignDriver={(resource) =>
            openCreate({
              driverId: resource.driver?.id ?? "",
              vehicleId: resource.vehicle.id,
            })
          }
          onStartFreightFromAvailable={startFreightFromAvailable}
          onMoveDemand={moveDemandToMacroStage}
          onCreateFreight={() => openCreate()}
          onOpenStage={setStageDrawerId}
        />
      ) : (
        <FreightTable
          rows={filteredDemands}
          smartflowOn={smartflowOn}
          onOpenDemand={openDemand}
          onOpenMap={() => navigate({ to: "/mapa" })}
          onOpenStatus={(demand) => {
            setEditStatusValue(demand.status);
            setEditStatusId(demand.id);
          }}
        />
      )}

      <Modal
        open={!!stageDrawer}
        onOpenChange={(open) => !open && setStageDrawerId(null)}
        title={stageDrawer?.label ?? ""}
        description={
          stageDrawerId === "DISPONIVEIS"
            ? `${stageDrawerCount} veículos disponíveis`
            : `${stageDrawerCount} demandas nesta etapa`
        }
        size="lg"
      >
        {stageDrawer && (
          <div className="space-y-3">
            <StageHeader stage={stageDrawer} total={stageDrawerCount} compact />
            {stageDrawer.id === "DISPONIVEIS" ? (
              <div className="grid gap-3 md:grid-cols-2">
                {boardAvailableResources.map((resource) => (
                  <AvailableDriverCard
                    key={resource.id}
                    resource={resource}
                    onAssign={() =>
                      openCreate({
                        driverId: resource.driver?.id ?? "",
                        vehicleId: resource.vehicle.id,
                      })
                    }
                  />
                ))}
                {boardAvailableResources.length === 0 && (
                  <EmptyState title="Nenhum veículo livre" />
                )}
              </div>
            ) : (
              <div className="grid gap-3 md:grid-cols-2">
                {stageDrawerDemands.map((demand) => (
                  <FreightCard
                    key={demand.id}
                    demand={demand}
                    onOpen={() => openDemand(demand.id)}
                    onOpenStatus={() => {
                      setEditStatusValue(demand.status);
                      setEditStatusId(demand.id);
                    }}
                  />
                ))}
                {stageDrawerDemands.length === 0 && (
                  <EmptyState title="Nenhuma demanda nesta etapa" />
                )}
              </div>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={!!demandPanel}
        onOpenChange={(open) => !open && closeDemandPanel()}
        title={demandPanel?.mode === "create" ? "Criar frete" : (selectedDemand?.code ?? "Demanda")}
        description={
          demandPanel?.mode === "create"
            ? "Criação guiada de demanda operacional"
            : "Detalhe e continuação da operação"
        }
        size="xl"
      >
        {demandPanel?.mode === "create" ? (
          <CreateFreightWorkspace
            createMode={createMode}
            setCreateMode={setCreateMode}
            individualForm={form}
            setIndividualForm={setForm}
            groupForm={groupForm}
            setGroupForm={setGroupForm}
            longTripForm={longTripForm}
            setLongTripForm={setLongTripForm}
            vehicles={vehicles}
            drivers={drivers}
            trailers={trailers}
            senders={senders}
            recipients={recipients}
            products={products}
            availableResources={availableDriverResources}
            activeDriverIds={activeDriverIds}
            activeTrailerIds={activeTrailerIds}
            assetAssignmentMode={assetAssignmentMode}
            suggestedIndividualPaymentTerm={suggestedIndividualPaymentTerm}
            suggestedGroupPaymentTerm={suggestedGroupPaymentTerm}
            attachments={createAttachments}
            setAttachments={setCreateAttachments}
            onCreateIndividual={createFreight}
            onCreateGroup={createGroupFreight}
            onCreateLongTrip={createLongTripFreights}
          />
        ) : selectedDemand ? (
          <DemandWorkspace
            mode="detail"
            demand={selectedDemand}
            vehicles={vehicles}
            drivers={drivers}
            trailers={trailers}
            senders={senders}
            recipients={recipients}
            products={products}
            activeDriverIds={activeDriverIds}
            activeTrailerIds={activeTrailerIds}
            assetAssignmentMode={assetAssignmentMode}
            onAdvance={registerDriverStep}
            onFinalCommand={setFinalCommand}
            onDocument={handleDocument}
            onApproveNote={approveNote}
            onRejectNote={rejectNote}
            smartflowPanel={
              smartflowOn && selectedDemand.currentFreightId ? (
                <SmartflowFreightPanel
                  freightId={selectedDemand.currentFreightId}
                  freightCode={selectedDemand.code}
                  state={smartflowStateOf(selectedDemand.currentFreightId)}
                  access={smartflow.access}
                  documentationStarted={macroStageReachedDocumentation(
                    selectedDemand.macroStage.id,
                  )}
                  onChanged={smartflow.reload}
                />
              ) : undefined
            }
            onAddLongTripFreight={
              manualAssetAssignment
                ? (demand) =>
                    openLongTripCreate({
                      vehicleId: demand.id,
                      driverId: demand.driver?.id ?? demand.driverId ?? "",
                      trailerId: demand.trailerId ?? demand.trailerIds?.[0] ?? "",
                    })
                : undefined
            }
          />
        ) : null}
      </Modal>

      <Modal
        open={!!editing}
        onOpenChange={(open) => !open && setEditStatusId(null)}
        title={editing ? `Alterar status - ${editing.plate}` : ""}
        description="Status operacional centralizado pela Gestão de Frota"
        size="sm"
        footer={
          <div className="flex w-full justify-end gap-2">
            <Button variant="ghost" onClick={() => setEditStatusId(null)}>
              Cancelar
            </Button>
            <Button
              onClick={async () => {
                if (editing) {
                  // Status do veículo e etapa do frete são informações distintas: com frete
                  // ativo, a etapa só muda pela movimentação manual auditada.
                  await setVehicleStatus(
                    editing.id,
                    editStatusValue,
                    editing.currentFreightId ? undefined : stageFromLegacyStatus(editStatusValue),
                  );
                  setEditStatusId(null);
                }
              }}
            >
              Confirmar
            </Button>
          </div>
        }
      >
        <Select
          value={editStatusValue}
          onValueChange={(value) => setEditStatusValue(value as VehicleStatus)}
        >
          <SelectTrigger className="h-10 text-[12.5px]">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {ALL_STATUSES.map((status) => (
              <SelectItem key={status} value={status}>
                {VEHICLE_STATUS_LABEL[status]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Modal>

      <ManualMoveDialog
        open={!!manualMove}
        vehicle={manualMove?.vehicle ?? null}
        targetMacroStage={manualMove?.targetMacroStage ?? null}
        initialTargetCode={manualMove?.initialTargetCode ?? null}
        documents={freightDocuments}
        boardProfile={boardProfile}
        smartflowCteReady={
          smartflowOn &&
          smartflowCteReady(smartflowStateOf(manualMove?.vehicle.currentFreightId)?.docSummary)
        }
        onOpenChange={(open) => {
          if (!open) setManualMove(null);
        }}
        onApplied={async () => {
          await loadAll({ force: true, silent: true });
        }}
        onConflict={() => loadAll({ force: true, silent: true })}
        onDocumentsChanged={() => setDocumentsNonce((current) => current + 1)}
      />

      <Modal
        open={!!closeFreightDemand}
        onOpenChange={(open) => {
          if (!open && !closingFreight) setCloseFreightDemand(null);
        }}
        title={
          closeFreightDemand ? `Encerrar frete - ${closeFreightDemand.plate}` : "Encerrar frete"
        }
        description="O frete será arquivado antes de o veículo voltar para Disponíveis"
        size="sm"
        footer={
          <div className="flex w-full justify-end gap-2">
            <Button
              variant="ghost"
              onClick={() => setCloseFreightDemand(null)}
              disabled={closingFreight}
            >
              Cancelar
            </Button>
            <Button onClick={confirmCloseFreight} disabled={closingFreight}>
              {closingFreight ? "Arquivando..." : "Arquivar e disponibilizar"}
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-2xl border border-warning/30 bg-warning/10 p-4">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-warning" />
            <p className="text-[12px] leading-relaxed text-muted-foreground">
              Eventos e documentos do freight_id atual serão preservados em Históricos. O
              current_freight_id só será limpo pela rotina transacional de arquivamento.
            </p>
          </div>
          {smartflowOn && closeFreightCiotWarning && (
            <div
              data-ciot-archive-warning
              className="flex items-start gap-3 rounded-2xl border border-border bg-surface-2/45 p-4"
            >
              <FileCheck2 className="mt-0.5 size-5 shrink-0 text-primary" />
              <p className="text-[12px] leading-relaxed text-foreground">
                {closeFreightCiotWarning}
              </p>
            </div>
          )}
          {smartflowOn && closeFreightMdfeWarning && (
            <div
              data-mdfe-archive-warning
              className="flex items-start gap-3 rounded-2xl border border-border bg-surface-2/45 p-4"
            >
              <FileCheck2 className="mt-0.5 size-5 shrink-0 text-primary" />
              <p className="text-[12px] leading-relaxed text-foreground">
                {closeFreightMdfeWarning}
              </p>
            </div>
          )}
          <div className="space-y-2">
            <div className="label-tiny">Tipo de encerramento</div>
            <Select value={closeFreightReason} onValueChange={setCloseFreightReason}>
              <SelectTrigger className="h-11">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="finalizado_pela_expedicao">Frete finalizado</SelectItem>
                <SelectItem value="cancelado_pela_expedicao">Frete cancelado</SelectItem>
                <SelectItem value="correcao_operacional">Correção operacional</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function Metrics({
  totals,
  documentationLabel,
}: {
  totals: Record<string, number>;
  /** SmartFlow ligado: a coluna "Aguardando Ct-e/Mdf-e" vira "Documentação". */
  documentationLabel?: string;
}) {
  const items = [
    ["Ativos", totals.active, ListChecks, "primary"],
    ["Disponíveis", totals.available, ClipboardCheck, "primary"],
    ["Carregamento", totals.loading, RouteIcon, "success"],
    [documentationLabel ?? "Aguardando Ct-e/Mdf-e", totals.cte, FileCheck2, "maintenance"],
    ["Descarga", totals.delivery, Truck, "success"],
    ["Rota finalizada", totals.done, CheckCircle2, "muted"],
  ] as const;

  return (
    <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
      {items.map(([label, value, Icon, tone]) => (
        <div
          key={label}
          className="premium-card p-4 transition hover:-translate-y-0.5 hover:border-primary/25"
        >
          <div className="flex items-center justify-between gap-3">
            <div
              className={cn(
                "flex size-10 items-center justify-center rounded-2xl border",
                TONE_CLASS[tone],
              )}
            >
              <Icon className="size-4" />
            </div>
            <span className="font-sans text-[22px] font-black text-foreground">{value}</span>
          </div>
          <div className="mt-3 text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
            {label}
          </div>
        </div>
      ))}
    </section>
  );
}

function ViewToggle({ value, onChange }: { value: ViewMode; onChange: (value: ViewMode) => void }) {
  return (
    <div className="inline-flex rounded-2xl border border-border bg-surface-2/70 p-1">
      {(["pipeline", "table"] as ViewMode[]).map((mode) => (
        <button
          key={mode}
          type="button"
          onClick={() => onChange(mode)}
          className={cn(
            "rounded-xl px-3 py-2 text-[12px] font-bold transition",
            value === mode
              ? "bg-primary text-primary-foreground shadow-sm"
              : "text-muted-foreground hover:bg-accent",
          )}
        >
          {mode === "pipeline" ? "Pipeline" : "Tabela"}
        </button>
      ))}
    </div>
  );
}

function FreightPipeline({
  stages,
  availableDrivers,
  demands,
  countsByStage,
  onOpenDemand,
  onOpenStatus,
  onAssignDriver,
  onStartFreightFromAvailable,
  onMoveDemand,
  onCreateFreight,
  onOpenStage,
}: {
  stages: FreightMacroStage[];
  availableDrivers: AvailableDriverResource[];
  demands: FreightDemand[];
  countsByStage: Record<FreightMacroStageId, number>;
  onOpenDemand: (id: string) => void;
  onOpenStatus: (demand: FreightDemand) => void;
  onAssignDriver: (resource: AvailableDriverResource) => void;
  onStartFreightFromAvailable: (
    resource: AvailableDriverResource,
    targetStageId: FreightMacroStageId,
  ) => Promise<void>;
  onMoveDemand: (demand: FreightDemand, targetStageId: FreightMacroStageId) => Promise<void>;
  onCreateFreight: () => void;
  onOpenStage: (id: FreightMacroStageId) => void;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
  );
  const [activeItem, setActiveItem] = useState<
    | { kind: "demand"; demand: FreightDemand }
    | { kind: "available"; resource: AvailableDriverResource }
    | null
  >(null);

  const handleDragStart = (event: DragStartEvent) => {
    const item = event.active.data.current as
      | { kind: "demand"; demand: FreightDemand }
      | { kind: "available"; resource: AvailableDriverResource }
      | undefined;
    setActiveItem(item ?? null);
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    const item = event.active.data.current as
      | { kind: "demand"; demand: FreightDemand }
      | { kind: "available"; resource: AvailableDriverResource }
      | undefined;
    const targetStageId = event.over?.id as FreightMacroStageId | undefined;
    setActiveItem(null);
    if (!item || !targetStageId) return;

    if (item.kind === "available") {
      await onStartFreightFromAvailable(item.resource, targetStageId);
      return;
    }
    await onMoveDemand(item.demand, targetStageId);
  };

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragStart={handleDragStart}
      onDragCancel={() => setActiveItem(null)}
      onDragEnd={(event) => void handleDragEnd(event)}
    >
      <section className="grid gap-2.5 xl:grid-cols-5">
        {stages.map((stage) => {
          const stageDemands = demands.filter((demand) => demand.macroStage.id === stage.id);
          const visibleDemands = stageDemands.slice(0, 5);
          const visibleDrivers = availableDrivers.slice(0, 5);
          const visible = stage.id === "DISPONIVEIS" ? visibleDrivers : visibleDemands;
          const hidden = Math.max(
            0,
            (stage.id === "DISPONIVEIS" ? availableDrivers.length : stageDemands.length) -
              visible.length,
          );

          return (
            <DroppablePipelineColumn
              key={stage.id}
              stage={stage}
              total={countsByStage[stage.id]}
              onOpen={() => onOpenStage(stage.id)}
              action={
                stage.id === "DISPONIVEIS" ? (
                  <Button
                    size="sm"
                    className="h-7 shrink-0 px-2 text-[10.5px]"
                    onClick={(event) => {
                      event.stopPropagation();
                      onCreateFreight();
                    }}
                  >
                    Novo Frete
                  </Button>
                ) : null
              }
              footer={
                hidden > 0 ? (
                  <button
                    type="button"
                    onClick={() => onOpenStage(stage.id)}
                    className="mx-2.5 mb-2.5 flex items-center justify-between rounded-xl border border-primary/20 bg-primary/10 px-2.5 py-1.5 text-[11px] font-bold text-primary transition hover:bg-primary/15"
                  >
                    + {hidden} demandas
                    <span className="inline-flex items-center gap-1">
                      Ver todos <ChevronRight className="size-3" />
                    </span>
                  </button>
                ) : null
              }
            >
              {stage.id === "DISPONIVEIS"
                ? visibleDrivers.map((resource) => (
                    <AvailableDriverCard
                      key={resource.id}
                      resource={resource}
                      onAssign={() => onAssignDriver(resource)}
                      draggable
                    />
                  ))
                : visibleDemands.map((demand) => (
                    <FreightCard
                      key={demand.id}
                      demand={demand}
                      onOpen={() => onOpenDemand(demand.id)}
                      onOpenStatus={() => onOpenStatus(demand)}
                      draggable
                    />
                  ))}
              {visible.length === 0 && (
                <EmptyState
                  title={stage.id === "DISPONIVEIS" ? "Nenhum veículo livre" : "Sem demandas"}
                  compact
                />
              )}
            </DroppablePipelineColumn>
          );
        })}
      </section>

      {typeof document !== "undefined" &&
        createPortal(
          <DragOverlay dropAnimation={{ duration: 180, easing: "ease-out" }}>
            {activeItem ? (
              <div className="w-[280px] max-w-[calc(100vw-2rem)]">
                {activeItem.kind === "demand" ? (
                  <FreightCard demand={activeItem.demand} isOverlay />
                ) : (
                  <AvailableDriverCard
                    resource={activeItem.resource}
                    onAssign={() => undefined}
                    isOverlay
                  />
                )}
              </div>
            ) : null}
          </DragOverlay>,
          document.body,
        )}
    </DndContext>
  );
}

function DroppablePipelineColumn({
  stage,
  total,
  onOpen,
  action,
  footer,
  children,
}: {
  stage: FreightMacroStage;
  total: number;
  onOpen: () => void;
  action?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const droppable = useDroppable({ id: stage.id });

  return (
    <div
      ref={droppable.setNodeRef}
      data-pipeline-column={stage.id}
      data-pipeline-label={stage.label}
      className={cn(
        "premium-card flex min-h-[300px] min-w-0 flex-col overflow-hidden transition-[border-color,box-shadow,background-color] duration-200",
        droppable.isOver &&
          "border-primary/60 bg-primary/[0.035] shadow-[inset_0_0_0_1px_color-mix(in_oklch,var(--color-primary)_30%,transparent),0_18px_45px_color-mix(in_oklch,var(--color-primary)_10%,transparent)]",
      )}
    >
      <StageHeader stage={stage} total={total} onOpen={onOpen} action={action} />
      <div className="grid min-w-0 flex-1 content-start gap-2 p-2.5">{children}</div>
      {footer}
    </div>
  );
}

function StageHeader({
  stage,
  total,
  compact,
  onOpen,
  action,
}: {
  stage: FreightMacroStage;
  total: number;
  compact?: boolean;
  onOpen?: () => void;
  action?: ReactNode;
}) {
  const Icon = MACRO_STAGE_ICONS[stage.id];
  return (
    <div
      className={cn(
        "border-b border-border/80 bg-surface/35 px-3 py-3",
        compact && "rounded-2xl border bg-surface-2/45",
      )}
    >
      <div className="flex items-start justify-between gap-2.5">
        <button
          type="button"
          onClick={onOpen}
          disabled={!onOpen}
          className="flex min-w-0 flex-1 items-start gap-2.5 text-left disabled:cursor-default"
        >
          <div
            className={cn(
              "flex size-8 shrink-0 items-center justify-center rounded-xl border",
              TONE_CLASS[stage.tone],
            )}
          >
            <Icon className="size-3.5" />
          </div>
          <div className="min-w-0">
            <h3 className="truncate text-[12.5px] font-extrabold text-foreground">{stage.label}</h3>
            <p className="mt-0.5 line-clamp-1 text-[10.5px] text-muted-foreground">
              {stage.description}
            </p>
          </div>
        </button>
        {action}
        <span
          className={cn(
            "rounded-full border px-2 py-0.5 font-sans text-[10px] font-black",
            TONE_CLASS[stage.tone],
          )}
        >
          {total}
        </span>
      </div>
    </div>
  );
}

function FreightCard({
  demand,
  onOpen,
  draggable,
  isOverlay,
}: {
  demand: FreightDemand;
  onOpen?: () => void;
  onOpenStatus?: () => void;
  draggable?: boolean;
  isOverlay?: boolean;
}) {
  const urgent = isUrgentMicroStatus(demand.microStatus);
  const trailerLabel = cardTrailerLabel(demand.trailer);
  const productLabel = cardProductLabel(demand.product);
  const routeLabel = cardRouteLabel(demand.sender, demand.recipient);
  const drag = useDraggable({
    id: isOverlay ? `overlay-demand-${demand.id}` : `demand-${demand.id}`,
    data: { kind: "demand", demand },
    disabled: !draggable || isOverlay,
  });
  const docState = demand.macroStage.id === "AGUARDANDO_CTE" ? demand.smartflow : undefined;

  return (
    <article
      ref={drag.setNodeRef}
      data-freight-card={demand.plate}
      data-macro-stage={demand.macroStage.id}
      data-fleet-type={demand.fleetType}
      data-smartflow-doc={docState?.docStatus ?? undefined}
      className={cn(
        "group w-full min-w-0 touch-pan-y select-none overflow-hidden rounded-xl border bg-surface-2/55 px-2.5 py-2 text-left shadow-sm transition-[transform,opacity,box-shadow,border-color,background-color] duration-200 hover:-translate-y-0.5 hover:bg-surface-2",
        draggable && "cursor-grab active:cursor-grabbing",
        drag.isDragging && !isOverlay && "opacity-25",
        isOverlay &&
          "rotate-[1.2deg] scale-[1.025] border-primary/70 shadow-[0_22px_60px_color-mix(in_oklch,var(--color-primary)_25%,transparent)]",
        urgent
          ? "animate-pulse border-destructive/55 bg-destructive/[0.04] shadow-[0_0_0_1px_color-mix(in_oklch,var(--color-destructive)_28%,transparent),0_0_18px_color-mix(in_oklch,var(--color-destructive)_18%,transparent)] hover:border-destructive/70 disabled:hover:border-destructive/55"
          : [CARD_TONE_CLASS[demand.microStatus.tone], "disabled:hover:border-border"],
      )}
    >
      <button type="button" onClick={onOpen} disabled={!onOpen} className="block w-full text-left">
        <div className="flex min-w-0 items-start justify-between gap-2">
          <div className="min-w-0 space-y-0.5">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-sans text-[13px] font-black text-foreground">
                {cardValue(demand.plate)}
              </span>
              {demand.ownership === "terceiro" && (
                <span className="shrink-0 rounded-full border border-border bg-surface px-1.5 py-px text-[9.5px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                  Terceiro
                </span>
              )}
            </div>
            <div className="truncate text-[11px] font-medium text-muted-foreground">
              {trailerLabel}
            </div>
            <div className="truncate text-[11px] font-medium text-muted-foreground">
              {productLabel}
            </div>
            <div className="truncate text-[11px] font-medium text-muted-foreground">
              {routeLabel}
            </div>
          </div>
          {draggable && (
            <span
              ref={drag.setActivatorNodeRef}
              {...drag.attributes}
              {...drag.listeners}
              onClick={(event) => event.stopPropagation()}
              className="inline-flex size-6 shrink-0 touch-none items-center justify-center rounded-lg text-muted-foreground group-hover:bg-primary/10 group-hover:text-primary"
            >
              <GripVertical className="size-3.5" />
            </span>
          )}
        </div>
      </button>
      <div className="mt-2 flex min-w-0 flex-wrap items-center gap-1">
        <MicroStatusBadge status={demand.microStatus} />
        {demand.smartflowLegacy && <LegacyFlowBadge />}
      </div>
      {docState && (
        <DocStreamDots summary={docState.docSummary} code={docState.docStatus} className="mt-1.5" />
      )}
    </article>
  );
}

function AvailableDriverCard({
  resource,
  onAssign,
  draggable,
  isOverlay,
}: {
  resource: AvailableDriverResource;
  onAssign: () => void;
  draggable?: boolean;
  isOverlay?: boolean;
}) {
  const status: MicroStatus = {
    label: isAvailableVehicleSituation(resource.vehicle.situation)
      ? VEHICLE_SITUATION_LABEL[resource.vehicle.situation]
      : VEHICLE_STATUS_LABEL[resource.vehicle.status],
    tone:
      resource.vehicle.situation === "disponivel-oficina" ||
      resource.vehicle.status === "disponivel-oficina"
        ? "maintenance"
        : "primary",
  };
  const trailerLabel = cardTrailerLabel(resource.trailer);
  const locationLabel = cardLocationLabel(resource.vehicle.city, resource.vehicle.state);
  const drag = useDraggable({
    id: isOverlay ? `overlay-available-${resource.id}` : `available-${resource.id}`,
    data: { kind: "available", resource },
    disabled: !draggable || isOverlay,
  });

  return (
    <button
      ref={drag.setNodeRef}
      type="button"
      onClick={onAssign}
      data-available-card={resource.vehicle.plate}
      data-fleet-type={resource.fleetType}
      className={cn(
        "group w-full min-w-0 touch-pan-y select-none overflow-hidden rounded-xl border bg-surface-2/55 px-2.5 py-2 text-left shadow-sm transition-[transform,opacity,box-shadow,border-color,background-color] duration-200 hover:-translate-y-0.5 hover:bg-surface-2",
        draggable && "cursor-grab active:cursor-grabbing",
        drag.isDragging && !isOverlay && "opacity-25",
        isOverlay &&
          "rotate-[1.2deg] scale-[1.025] border-primary/70 shadow-[0_22px_60px_color-mix(in_oklch,var(--color-primary)_25%,transparent)]",
        CARD_TONE_CLASS[status.tone],
      )}
    >
      <div className="flex min-w-0 items-start justify-between gap-2">
        <div className="min-w-0 space-y-0.5">
          <div className="truncate font-sans text-[13px] font-black text-foreground">
            {cardValue(resource.vehicle.plate)}
          </div>
          <div className="truncate text-[11px] font-medium text-muted-foreground">
            {cardValue(resource.driver?.name)}
          </div>
          <div className="truncate text-[11px] font-medium text-muted-foreground">
            {trailerLabel}
          </div>
          <div className="truncate text-[11px] font-medium text-muted-foreground">
            {locationLabel}
          </div>
        </div>
        {draggable && (
          <span
            ref={drag.setActivatorNodeRef}
            {...drag.attributes}
            {...drag.listeners}
            onClick={(event) => event.stopPropagation()}
            className="inline-flex size-6 shrink-0 touch-none items-center justify-center rounded-lg text-muted-foreground group-hover:bg-primary/10 group-hover:text-primary"
          >
            <GripVertical className="size-3.5" />
          </span>
        )}
      </div>
      <div className="mt-2 flex min-w-0 items-center">
        <MicroStatusBadge status={status} />
      </div>
    </button>
  );
}

function FreightTable({
  rows,
  smartflowOn,
  onOpenDemand,
  onOpenMap,
  onOpenStatus,
}: {
  rows: FreightDemand[];
  /** Coluna Documentação com o microstatus do SmartFlow. */
  smartflowOn?: boolean;
  onOpenDemand: (id: string) => void;
  onOpenMap: () => void;
  onOpenStatus: (demand: FreightDemand) => void;
}) {
  return (
    <section className="premium-card overflow-hidden">
      <div className="flex flex-col gap-2 border-b border-border/80 bg-surface/35 px-4 py-4 md:flex-row md:items-center md:justify-between md:px-5">
        <div>
          <div className="label-tiny">Visualização secundária</div>
          <h2 className="mt-1 text-[17px] font-extrabold text-foreground">
            Tabela operacional preservada
          </h2>
        </div>
        <div className="text-[12px] font-semibold text-muted-foreground">
          {rows.length} registros encontrados
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="data-table min-w-[1240px]">
          <thead>
            <tr>
              <th>Frete</th>
              <th>Placa</th>
              <th>Motorista</th>
              <th>Etapa</th>
              {smartflowOn && <th>Documentação</th>}
              <th>Status</th>
              <th>Origem</th>
              <th>Destino</th>
              <th>Produto</th>
              <th>Atualizado</th>
              <th>Situação</th>
              <th className="text-right">Ações</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((demand) => (
              <tr
                key={demand.id}
                data-freight-row={demand.plate}
                data-fleet-type={demand.fleetType}
              >
                <td className="font-sans text-[12px] font-black">{demand.code}</td>
                <td className="font-sans text-[13px] font-black text-foreground">{demand.plate}</td>
                <td className="font-medium">{demand.driver?.name ?? "-"}</td>
                {/* Com a coluna Documentação a tabela aperta: a etapa fica numa linha só. */}
                <td className="whitespace-nowrap">
                  <FreightStatusBadge stage={demand.stage} />
                </td>
                {smartflowOn && (
                  <td>
                    {demand.smartflowLegacy ? (
                      <LegacyFlowBadge />
                    ) : demand.smartflow?.docStatus &&
                      macroStageReachedDocumentation(demand.macroStage.id) ? (
                      <DocStatusBadge code={demand.smartflow.docStatus} />
                    ) : (
                      <span className="text-muted-foreground">-</span>
                    )}
                  </td>
                )}
                <td>
                  <button
                    type="button"
                    title="Alterar status"
                    onClick={() => onOpenStatus(demand)}
                    className="inline-flex items-center gap-2 rounded-full border border-border bg-surface-2/70 px-1.5 py-1 transition hover:border-primary/40 hover:bg-primary/10"
                  >
                    <StatusBadge status={demand.status} full />
                    <RefreshCw className="size-3.5 text-muted-foreground" />
                  </button>
                </td>
                <td className="text-muted-foreground">
                  {demand.sender ? `${demand.sender.city}/${demand.sender.state}` : "-"}
                </td>
                <td className="text-muted-foreground">
                  {demand.recipient ? `${demand.recipient.city}/${demand.recipient.state}` : "-"}
                </td>
                <td className="font-sans text-[12px] font-bold">{demand.product?.name ?? "-"}</td>
                <td className="font-sans text-[11.5px] text-muted-foreground">
                  {formatRelative(demand.updatedAt)}
                </td>
                <td>
                  <span
                    className={cn(
                      "inline-flex items-center rounded-full border px-2.5 py-1 font-sans text-[10px] font-bold uppercase leading-none tracking-[0.12em]",
                      SITUACAO_TONE[demand.situacao],
                    )}
                  >
                    {SITUACAO_LABEL[demand.situacao]}
                  </span>
                </td>
                <td className="text-right">
                  <div className="inline-flex items-center gap-1 rounded-2xl border border-border bg-surface-2/60 p-1">
                    <IconButton
                      title="Visualizar"
                      icon={Eye}
                      onClick={() => onOpenDemand(demand.id)}
                    />
                    <IconButton
                      title="Alterar status"
                      icon={RefreshCw}
                      onClick={() => onOpenStatus(demand)}
                    />
                    <IconButton title="Abrir no mapa" icon={MapPin} onClick={onOpenMap} />
                  </div>
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td
                  colSpan={smartflowOn ? 12 : 11}
                  className="py-10 text-center text-[12.5px] text-muted-foreground"
                >
                  Nenhuma demanda encontrada com os filtros atuais.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function CreateFreightWorkspace({
  createMode,
  setCreateMode,
  individualForm,
  setIndividualForm,
  groupForm,
  setGroupForm,
  longTripForm,
  setLongTripForm,
  vehicles,
  drivers,
  trailers,
  senders,
  recipients,
  products,
  availableResources,
  activeDriverIds,
  activeTrailerIds,
  assetAssignmentMode,
  suggestedIndividualPaymentTerm,
  suggestedGroupPaymentTerm,
  attachments,
  setAttachments,
  onCreateIndividual,
  onCreateGroup,
  onCreateLongTrip,
}: {
  createMode: FreightCreateMode;
  setCreateMode: (mode: FreightCreateMode) => void;
  individualForm: FreightFormState;
  setIndividualForm: (form: FreightFormState) => void;
  groupForm: GroupFreightFormState;
  setGroupForm: (form: GroupFreightFormState) => void;
  longTripForm: LongTripFormState;
  setLongTripForm: (form: LongTripFormState) => void;
  vehicles: Vehicle[];
  drivers: Driver[];
  trailers: Trailer[];
  senders: Sender[];
  recipients: Recipient[];
  products: Product[];
  availableResources: AvailableDriverResource[];
  activeDriverIds: Set<string>;
  activeTrailerIds: Set<string>;
  assetAssignmentMode: AssetAssignmentMode;
  suggestedIndividualPaymentTerm: number | null;
  suggestedGroupPaymentTerm: number | null;
  attachments: File[];
  setAttachments: (files: File[]) => void;
  onCreateIndividual: () => void;
  onCreateGroup: () => void;
  onCreateLongTrip: () => void;
}) {
  const manualAssetAssignment = assetAssignmentMode === "manual_per_freight";
  const createModes: FreightCreateMode[] = ["individual", "group", "long-trip"];

  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-2xl border border-border bg-surface-2/70 p-1">
        {createModes.map((mode) => (
          <button
            key={mode}
            type="button"
            onClick={() => setCreateMode(mode)}
            className={cn(
              "rounded-xl px-3 py-2 text-[12px] font-bold transition",
              createMode === mode
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-accent",
            )}
          >
            {mode === "individual"
              ? "Criar Frete Individual"
              : mode === "long-trip"
                ? "Tiro Longo"
                : "Criar Frete em Grupo"}
          </button>
        ))}
      </div>

      {manualAssetAssignment && (
        <div className="rounded-2xl border border-primary/20 bg-primary/5 px-4 py-3 text-[12.5px] font-semibold text-muted-foreground">
          Modo JO Transportes: motorista, trator e caçamba são escolhidos manualmente neste frete.
          Vínculos fixos do cadastro não bloqueiam a criação.
        </div>
      )}

      {createMode === "long-trip" ? (
        <LongTripWorkspace
          form={longTripForm}
          setForm={setLongTripForm}
          vehicles={vehicles}
          drivers={drivers}
          trailers={trailers}
          senders={senders}
          recipients={recipients}
          products={products}
          activeTrailerIds={activeTrailerIds}
          onCreate={onCreateLongTrip}
        />
      ) : createMode === "individual" ? (
        <DemandWorkspace
          mode="create"
          form={individualForm}
          setForm={setIndividualForm}
          vehicles={vehicles}
          drivers={drivers}
          trailers={trailers}
          senders={senders}
          recipients={recipients}
          products={products}
          activeDriverIds={activeDriverIds}
          activeTrailerIds={activeTrailerIds}
          assetAssignmentMode={assetAssignmentMode}
          suggestedPaymentTerm={suggestedIndividualPaymentTerm}
          attachmentsSlot={
            <FreightAttachmentPicker files={attachments} onChange={setAttachments} />
          }
          onCreate={onCreateIndividual}
        />
      ) : (
        <GroupFreightWorkspace
          form={groupForm}
          setForm={setGroupForm}
          senders={senders}
          recipients={recipients}
          products={products}
          availableResources={availableResources}
          suggestedPaymentTerm={suggestedGroupPaymentTerm}
          attachmentsSlot={
            <FreightAttachmentPicker files={attachments} onChange={setAttachments} />
          }
          onCreate={onCreateGroup}
        />
      )}
    </div>
  );
}

const FREIGHT_ATTACHMENT_ACCEPT =
  "image/jpeg,image/png,image/webp,image/heic,image/heif,application/pdf,application/xml,text/xml,text/plain,.pdf,.xml,.txt,.jpg,.jpeg,.png,.webp,.heic,.heif";
const FREIGHT_ATTACHMENT_MAX_BYTES = 20 * 1024 * 1024;

function formatAttachmentSize(bytes: number) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

function FreightAttachmentPicker({
  files,
  onChange,
}: {
  files: File[];
  onChange: (files: File[]) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  const addFiles = (list: FileList | null) => {
    if (!list || list.length === 0) return;
    const accepted: File[] = [];
    for (const file of Array.from(list)) {
      if (file.size > FREIGHT_ATTACHMENT_MAX_BYTES) {
        toast.error("Arquivo muito grande", {
          description: `${file.name} passa de 20 MB.`,
        });
        continue;
      }
      const duplicate = files.some(
        (current) => current.name === file.name && current.size === file.size,
      );
      if (!duplicate) accepted.push(file);
    }
    if (accepted.length) onChange([...files, ...accepted]);
  };

  return (
    <div className="space-y-2 rounded-2xl border border-dashed border-border bg-surface-2/40 p-3">
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={FREIGHT_ATTACHMENT_ACCEPT}
        className="hidden"
        onChange={(event) => {
          addFiles(event.target.files);
          event.target.value = "";
        }}
      />
      <Button
        type="button"
        variant="outline"
        className="h-10 w-full gap-2"
        onClick={() => inputRef.current?.click()}
      >
        <Paperclip className="size-4" />
        Anexar Arquivo
      </Button>
      <p className="text-[11.5px] font-semibold text-muted-foreground">
        {files.length
          ? "Os arquivos vão para Docs no app do motorista ao criar o frete."
          : "Opcional. PDF, foto ou XML vão direto para Docs no app do motorista."}
      </p>
      {files.length > 0 && (
        <ul className="space-y-1.5">
          {files.map((file, index) => (
            <li
              key={`${file.name}-${file.size}-${index}`}
              className="flex items-center gap-2 rounded-xl bg-background/60 px-2.5 py-2"
            >
              <FileText className="size-4 shrink-0 text-primary" />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-bold">{file.name}</span>
                <span className="block text-[11px] text-muted-foreground">
                  {formatAttachmentSize(file.size)}
                </span>
              </span>
              <button
                type="button"
                aria-label={`Remover ${file.name}`}
                onClick={() => onChange(files.filter((_, current) => current !== index))}
                className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                <X className="size-4" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function GroupFreightWorkspace({
  form,
  setForm,
  senders,
  recipients,
  products,
  availableResources,
  suggestedPaymentTerm,
  attachmentsSlot,
  onCreate,
}: {
  form: GroupFreightFormState;
  setForm: (form: GroupFreightFormState) => void;
  senders: Sender[];
  recipients: Recipient[];
  products: Product[];
  availableResources: AvailableDriverResource[];
  suggestedPaymentTerm: number | null;
  attachmentsSlot?: ReactNode;
  onCreate: () => void;
}) {
  const [plateFilter, setPlateFilter] = useState("");
  const [implementModelFilter, setImplementModelFilter] = useState("all");
  const [stateFilter, setStateFilter] = useState("all");
  const groupableResources = availableResources.filter((resource) => resource.driver);
  const normalizedPlateFilter = plateFilter.trim().toLowerCase();
  const implementModelOptions = Array.from(
    new Set(groupableResources.map((resource) => resource.implementModel.trim()).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b));
  const filteredResources = groupableResources.filter((resource) => {
    if (normalizedPlateFilter) {
      const searchablePlate = [
        resource.vehicle.plate,
        resource.driver?.name,
        resource.cityLabel,
        resource.vehicle.city,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      if (!searchablePlate.includes(normalizedPlateFilter)) return false;
    }

    if (implementModelFilter !== "all" && resource.implementModel !== implementModelFilter) {
      return false;
    }

    if (stateFilter !== "all" && resource.vehicle.state !== stateFilter) return false;

    return true;
  });
  const selectedResources = groupableResources.filter((resource) =>
    form.vehicleIds.includes(resource.vehicle.id),
  );
  const sender = senders.find((item) => item.id === form.senderId);
  const recipient = recipients.find((item) => item.id === form.recipientId);
  const product = products.find((item) => item.id === form.productId);
  const freightValue = parseFreightValue(form.freightValue);
  const freightTonPrice = parseFreightValue(form.freightTonPrice);
  const icmsPreview = freightIcmsPreview(
    sender?.state,
    recipient?.state,
    form.freightPricingMode === "fixed" ? freightValue : undefined,
  );
  const hasPricingValue =
    form.freightPricingMode === "per_ton" ? Boolean(freightTonPrice) : Boolean(freightValue);
  const validCreate =
    !!form.senderId &&
    !!form.recipientId &&
    !!form.productId &&
    !!form.freightPaymentType &&
    hasPricingValue &&
    form.vehicleIds.length > 0;

  const toggleVehicle = (vehicleId: string) => {
    setForm({
      ...form,
      vehicleIds: form.vehicleIds.includes(vehicleId)
        ? form.vehicleIds.filter((id) => id !== vehicleId)
        : [...form.vehicleIds, vehicleId],
    });
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-3">
        <Block
          step="1"
          icon={Building2}
          title="Dados do frete em grupo"
          subtitle="Origem, destino e produto serão aplicados a todos os caminhões selecionados."
        >
          <div className="grid gap-3 md:grid-cols-2">
            <SelectorField
              label="Remetente / origem"
              value={form.senderId}
              onChange={(value) => setForm({ ...form, senderId: value })}
              placeholder="Selecione o remetente"
              options={senders
                .filter((s) => s.active)
                .map((s) => ({ value: s.id, label: `${s.name} · ${s.city}/${s.state}` }))}
            />
            <SelectorField
              label="Destinatário / destino"
              value={form.recipientId}
              onChange={(value) => setForm({ ...form, recipientId: value })}
              placeholder="Selecione o destinatário"
              options={recipients
                .filter((r) => r.active)
                .map((r) => ({ value: r.id, label: `${r.name} · ${r.city}/${r.state}` }))}
            />
            <SelectorField
              label="Produto"
              value={form.productId}
              onChange={(value) => setForm({ ...form, productId: value })}
              placeholder="Selecione o produto"
              options={products
                .filter((item) => item.active)
                .map((item) => ({ value: item.id, label: item.name }))}
            />
            <Field label="Tipo de valor">
              <Select
                value={form.freightPricingMode}
                onValueChange={(value) =>
                  setForm({ ...form, freightPricingMode: value as FreightPricingMode })
                }
              >
                <SelectTrigger className="h-11 text-[13px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="fixed">Valor fixo</SelectItem>
                  <SelectItem value="per_ton">Valor por tonelada</SelectItem>
                </SelectContent>
              </Select>
            </Field>
            <Field
              label={form.freightPricingMode === "per_ton" ? "Valor da tonelada" : "Valor do frete"}
            >
              <Input
                value={
                  form.freightPricingMode === "per_ton" ? form.freightTonPrice : form.freightValue
                }
                onChange={(event) =>
                  setForm({
                    ...form,
                    [form.freightPricingMode === "per_ton" ? "freightTonPrice" : "freightValue"]:
                      event.target.value,
                  })
                }
                placeholder={
                  form.freightPricingMode === "per_ton" ? "Ex.: 185,00" : "Ex.: 12500,00"
                }
                inputMode="decimal"
                className="h-11"
              />
            </Field>
            <FreightTaxPreviewCard
              preview={icmsPreview}
              pricingMode={form.freightPricingMode}
              className="md:col-span-2"
            />
            <FreightPaymentSelector
              value={form.freightPaymentType}
              onChange={(value) => setForm({ ...form, freightPaymentType: value })}
              senderName={sender?.name}
              recipientName={recipient?.name}
              className="md:col-span-2"
            />
            <PaymentTermField
              value={form.paymentTermDays}
              suggestedDays={suggestedPaymentTerm}
              onChange={(value) =>
                setForm({ ...form, paymentTermDays: value, paymentTermTouched: true })
              }
              className="md:col-span-2"
            />
            <Field label="Observações" className="md:col-span-2">
              <Textarea
                value={form.observations}
                onChange={(event) => setForm({ ...form, observations: event.target.value })}
                placeholder="Observações internas para o frete em grupo..."
              />
            </Field>
          </div>
        </Block>

        <Block
          step="2"
          icon={Truck}
          title="Caminhões do grupo"
          subtitle="Selecione quantos caminhões vão executar o mesmo frete."
        >
          <div className="mb-3 grid gap-2 md:grid-cols-3">
            <div className="relative min-w-0">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={plateFilter}
                onChange={(event) => setPlateFilter(event.target.value)}
                placeholder="Filtrar por placa"
                className="h-11 pl-9"
              />
            </div>
            <Select value={implementModelFilter} onValueChange={setImplementModelFilter}>
              <SelectTrigger className="h-11 text-[13px]">
                <SelectValue placeholder="Modelo implemento" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os modelos</SelectItem>
                {implementModelOptions.map((model) => (
                  <SelectItem key={model} value={model}>
                    {model}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={stateFilter} onValueChange={setStateFilter}>
              <SelectTrigger className="h-11 text-[13px]">
                <SelectValue placeholder="Estado" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos os estados</SelectItem>
                {Array.from(
                  new Set(
                    groupableResources.map((resource) => resource.vehicle.state).filter(Boolean),
                  ),
                )
                  .sort()
                  .map((state) => (
                    <SelectItem key={state} value={state}>
                      {state}
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>
          <div className="mb-3 text-[12px] font-bold text-muted-foreground">
            {filteredResources.length} de {groupableResources.length} disponíveis
          </div>
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {filteredResources.map((resource) => {
              const selected = form.vehicleIds.includes(resource.vehicle.id);
              const implementType =
                resource.trailerLabel ||
                resource.trailer?.implementType ||
                resource.trailer?.implementModel ||
                resource.trailer?.type ||
                "Sem implemento";

              return (
                <button
                  key={resource.vehicle.id}
                  type="button"
                  onClick={() => toggleVehicle(resource.vehicle.id)}
                  className={cn(
                    "min-h-[84px] rounded-2xl border px-3 py-3 text-left transition",
                    selected
                      ? "border-primary/45 bg-primary/10 text-primary shadow-sm"
                      : "border-border bg-surface-2/55 text-foreground hover:border-primary/30 hover:bg-primary/5",
                  )}
                >
                  <div className="font-sans text-[15px] font-black">{resource.vehicle.plate}</div>
                  <div className="mt-1 truncate text-[12px] font-bold text-foreground/80">
                    {resource.driver?.name}
                  </div>
                  <div className="mt-1 text-[12px] font-bold text-muted-foreground">
                    {implementType}
                  </div>
                  <div className="mt-1 text-[11px] font-semibold text-foreground/75">
                    {resource.implementModel || "Modelo implemento não informado"}
                  </div>
                  <div className="mt-1 text-[11px] font-semibold text-muted-foreground/90">
                    {resource.cityLabel}
                  </div>
                </button>
              );
            })}
            {groupableResources.length === 0 && (
              <div className="rounded-2xl border border-dashed border-border bg-surface-2/45 px-4 py-6 text-center text-[12.5px] font-semibold text-muted-foreground sm:col-span-2 xl:col-span-3">
                Nenhum caminhão disponível com motorista vinculado.
              </div>
            )}
          </div>
        </Block>
      </div>

      <aside className="premium-card self-start overflow-hidden xl:sticky xl:top-4">
        <div className="border-b border-border/80 bg-surface/35 px-5 py-4">
          <div className="label-tiny">Resumo lateral</div>
          <h2 className="mt-1 text-[18px] font-extrabold text-foreground">Frete em grupo</h2>
        </div>
        <div className="space-y-3 p-5">
          <SummaryRow label="Caminhões" value={String(selectedResources.length)} />
          <SummaryRow label="Origem" value={sender ? `${sender.city}/${sender.state}` : "-"} />
          <SummaryRow
            label="Destino"
            value={recipient ? `${recipient.city}/${recipient.state}` : "-"}
          />
          <SummaryRow label="Produto" value={product?.name ?? "-"} />
          <SummaryRow
            label={form.freightPricingMode === "per_ton" ? "Preço" : "Valor"}
            value={pricingSummary(form.freightPricingMode, freightValue, freightTonPrice)}
          />
          <CheckLine ok={selectedResources.length > 0} label="Caminhões selecionados" />
          <CheckLine ok={!!sender} label="Remetente ativo" />
          <CheckLine ok={!!recipient} label="Destinatário ativo" />
          <CheckLine ok={!!product} label="Produto informado" />
          {attachmentsSlot}
          <Button className="mt-2 h-12 w-full" disabled={!validCreate} onClick={onCreate}>
            Criar frete em grupo <ArrowRight className="size-4" />
          </Button>
        </div>
      </aside>
    </div>
  );
}

function LongTripWorkspace({
  form,
  setForm,
  vehicles,
  drivers,
  trailers,
  senders,
  recipients,
  products,
  onCreate,
}: {
  form: LongTripFormState;
  setForm: (form: LongTripFormState) => void;
  vehicles: Vehicle[];
  drivers: Driver[];
  trailers: Trailer[];
  senders: Sender[];
  recipients: Recipient[];
  products: Product[];
  activeTrailerIds: Set<string>;
  onCreate: () => void;
}) {
  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === form.vehicleId);
  const selectedDriver = drivers.find((driver) => driver.id === form.driverId);
  const canCreate = Boolean(form.vehicleId && form.driverId && form.segments.length > 0);

  const setSegment = (index: number, patch: Partial<FreightFormState>) => {
    setForm({
      ...form,
      segments: form.segments.map((segment, currentIndex) =>
        currentIndex === index ? { ...segment, ...patch } : segment,
      ),
    });
  };

  const addSegment = () => {
    const last = form.segments[form.segments.length - 1];
    setForm({
      ...form,
      segments: [
        ...form.segments,
        {
          ...EMPTY_FORM,
          trailerId: last?.trailerId ?? "",
          freightPricingMode: last?.freightPricingMode ?? "fixed",
          freightPaymentType: last?.freightPaymentType ?? "",
          paymentTermDays: last?.paymentTermDays ?? "",
        },
      ],
    });
  };

  const removeSegment = (index: number) => {
    if (form.segments.length === 1) return;
    setForm({
      ...form,
      segments: form.segments.filter((_, currentIndex) => currentIndex !== index),
    });
  };

  const selectVehicle = (vehicleId: string) => {
    const vehicle = vehicles.find((item) => item.id === vehicleId);
    setForm({
      ...form,
      vehicleId,
      driverId: vehicle?.currentFreightId && vehicle.driverId ? vehicle.driverId : form.driverId,
    });
  };

  return (
    <div className="space-y-4">
      <Block
        step="1"
        icon={RouteIcon}
        title="Tiro longo"
        subtitle="Cadastre uma viagem com vários fretes ordenados para o mesmo motorista."
      >
        <div className="grid gap-3 md:grid-cols-2">
          <SelectorField
            label="Trator / placa"
            value={form.vehicleId}
            onChange={selectVehicle}
            placeholder="Selecione o trator"
            options={vehicles.map((vehicle) => ({
              value: vehicle.id,
              label: `${vehicle.plate} · ${vehicle.type} · ${
                vehicle.currentFreightId ? "em viagem" : "livre"
              }`,
            }))}
          />
          <SelectorField
            label="Motorista"
            value={form.driverId}
            onChange={(value) => setForm({ ...form, driverId: value })}
            placeholder="Selecione o motorista"
            options={drivers
              .filter((driver) => driver.active)
              .map((driver) => ({
                value: driver.id,
                label: `${driver.name} · ${driver.cnh || "CNH não informada"}`,
                disabled: Boolean(
                  selectedVehicle?.currentFreightId &&
                  selectedVehicle.driverId &&
                  selectedVehicle.driverId !== driver.id,
                ),
              }))}
          />
        </div>
        <div className="mt-3 rounded-2xl border border-border bg-surface-2/50 px-4 py-3 text-[12.5px] text-muted-foreground">
          {selectedVehicle?.currentFreightId
            ? `Este trator já está em operação. Os fretes abaixo serão adicionados à fila da viagem atual de ${selectedDriver?.name ?? "motorista selecionado"}.`
            : "O primeiro frete será liberado ao motorista agora; os demais ficarão na fila da mesma viagem."}
        </div>
      </Block>

      <Block
        step="2"
        icon={ListChecks}
        title="Fretes da rota"
        subtitle="Ordene os trechos na sequência que o motorista deve executar."
      >
        <div className="space-y-3">
          {form.segments.map((segment, index) => {
            const priceField =
              segment.freightPricingMode === "per_ton" ? "freightTonPrice" : "freightValue";
            const segmentSender = senders.find((item) => item.id === segment.senderId);
            const segmentRecipient = recipients.find((item) => item.id === segment.recipientId);
            const segmentFreightValue = parseFreightValue(segment.freightValue);
            const segmentIcmsPreview = freightIcmsPreview(
              segmentSender?.state,
              segmentRecipient?.state,
              segment.freightPricingMode === "fixed" ? segmentFreightValue : undefined,
            );
            return (
              <div key={index} className="rounded-2xl border border-border bg-background/55 p-3">
                <div className="mb-3 flex items-center justify-between gap-3">
                  <div>
                    <p className="label-tiny">Frete {index + 1}</p>
                    <h3 className="text-[14px] font-extrabold text-foreground">
                      {index === 0 && !selectedVehicle?.currentFreightId
                        ? "Frete atual"
                        : "Próximo frete"}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => removeSegment(index)}
                    disabled={form.segments.length === 1}
                    className="inline-flex size-8 items-center justify-center rounded-full text-muted-foreground transition hover:bg-destructive/10 hover:text-destructive disabled:opacity-30"
                    title="Remover frete"
                  >
                    <XCircle className="size-4" />
                  </button>
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  <SelectorField
                    label="Remetente / origem"
                    value={segment.senderId}
                    onChange={(value) => setSegment(index, { senderId: value })}
                    placeholder="Selecione o remetente"
                    options={senders
                      .filter((sender) => sender.active)
                      .map((sender) => ({
                        value: sender.id,
                        label: `${sender.name} · ${sender.city}/${sender.state}`,
                      }))}
                  />
                  <SelectorField
                    label="Destinatário / destino"
                    value={segment.recipientId}
                    onChange={(value) => setSegment(index, { recipientId: value })}
                    placeholder="Selecione o destinatário"
                    options={recipients
                      .filter((recipient) => recipient.active)
                      .map((recipient) => ({
                        value: recipient.id,
                        label: `${recipient.name} · ${recipient.city}/${recipient.state}`,
                      }))}
                  />
                  <SelectorField
                    label="Produto"
                    value={segment.productId}
                    onChange={(value) => setSegment(index, { productId: value })}
                    placeholder="Selecione o produto"
                    options={products
                      .filter((product) => product.active)
                      .map((product) => ({ value: product.id, label: product.name }))}
                  />
                  <SelectorField
                    label="Caçamba"
                    value={segment.trailerId || "__none"}
                    onChange={(value) =>
                      setSegment(index, { trailerId: value === "__none" ? "" : value })
                    }
                    placeholder="Selecione a caçamba"
                    options={[
                      { value: "__none", label: "Selecione uma caçamba", disabled: true },
                      ...trailers.map((trailer) => ({
                        value: trailer.id,
                        label: `${trailer.identifier} · ${trailer.implementModel || trailer.type}`,
                        disabled: Boolean(
                          trailer.vehicleId && trailer.vehicleId !== form.vehicleId,
                        ),
                      })),
                    ]}
                  />
                  <Field label="Tipo de valor">
                    <Select
                      value={segment.freightPricingMode}
                      onValueChange={(value) =>
                        setSegment(index, { freightPricingMode: value as FreightPricingMode })
                      }
                    >
                      <SelectTrigger className="h-11 text-[13px]">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="fixed">Valor fixo</SelectItem>
                        <SelectItem value="per_ton">Valor por tonelada</SelectItem>
                      </SelectContent>
                    </Select>
                  </Field>
                  <Field
                    label={
                      segment.freightPricingMode === "per_ton"
                        ? "Valor da tonelada"
                        : "Valor do frete"
                    }
                  >
                    <Input
                      value={segment[priceField]}
                      onChange={(event) => setSegment(index, { [priceField]: event.target.value })}
                      placeholder={
                        segment.freightPricingMode === "per_ton" ? "Ex.: 185,00" : "Ex.: 12500,00"
                      }
                      inputMode="decimal"
                      className="h-11"
                    />
                  </Field>
                  <FreightTaxPreviewCard
                    preview={segmentIcmsPreview}
                    pricingMode={segment.freightPricingMode}
                    className="md:col-span-2"
                  />
                  <FreightPaymentSelector
                    value={segment.freightPaymentType}
                    onChange={(value) => setSegment(index, { freightPaymentType: value })}
                    senderName={senders.find((item) => item.id === segment.senderId)?.name}
                    recipientName={recipients.find((item) => item.id === segment.recipientId)?.name}
                    className="md:col-span-2"
                  />
                  <PaymentTermField
                    value={segment.paymentTermDays}
                    suggestedDays={null}
                    onChange={(value) =>
                      setSegment(index, { paymentTermDays: value, paymentTermTouched: true })
                    }
                    className="md:col-span-2"
                  />
                  <Field label="Observações" className="md:col-span-2">
                    <Textarea
                      value={segment.observations}
                      onChange={(event) => setSegment(index, { observations: event.target.value })}
                      placeholder="Observações deste trecho..."
                    />
                  </Field>
                  <div className="md:col-span-2">
                    <FreightAttachmentPicker
                      files={segment.attachments ?? []}
                      onChange={(files) => setSegment(index, { attachments: files })}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-4 flex flex-col gap-2 sm:flex-row sm:justify-between">
          <Button type="button" variant="outline" onClick={addSegment} className="h-10">
            Adicionar frete à rota
          </Button>
          <Button type="button" onClick={onCreate} disabled={!canCreate} className="h-10">
            Criar tiro longo
          </Button>
        </div>
      </Block>
    </div>
  );
}

function DemandWorkspace({
  mode,
  demand,
  form,
  setForm,
  vehicles,
  drivers,
  trailers,
  senders,
  recipients,
  products,
  activeDriverIds,
  activeTrailerIds,
  assetAssignmentMode,
  suggestedPaymentTerm,
  attachmentsSlot,
  onCreate,
  onAdvance,
  onFinalCommand,
  onDocument,
  onApproveNote,
  onRejectNote,
  onAddLongTripFreight,
  smartflowPanel,
}: {
  mode: DemandMode;
  demand?: FreightDemand;
  form?: FreightFormState;
  setForm?: (form: FreightFormState) => void;
  vehicles: Vehicle[];
  drivers: Driver[];
  trailers: Trailer[];
  senders: Sender[];
  recipients: Recipient[];
  products: Product[];
  activeDriverIds: Set<string>;
  activeTrailerIds: Set<string>;
  assetAssignmentMode: AssetAssignmentMode;
  suggestedPaymentTerm?: number | null;
  attachmentsSlot?: ReactNode;
  onCreate?: () => void;
  onAdvance?: (demand: FreightDemand, explicitNext?: FreightStageId) => Promise<void>;
  onFinalCommand?: (demand: FreightDemand, command: FinalCommand) => Promise<void>;
  onDocument?: (demand: FreightDemand, kind: DocumentKind, file: File) => Promise<void>;
  onApproveNote?: (demand: FreightDemand) => Promise<void>;
  onRejectNote?: (demand: FreightDemand) => Promise<void>;
  onAddLongTripFreight?: (demand: FreightDemand) => void;
  /** SmartFlow ligado: documentação, tipo de frota e histórico do frete. */
  smartflowPanel?: ReactNode;
}) {
  const currentForm = form ?? EMPTY_FORM;
  const selectedVehicle = vehicles.find((vehicle) => vehicle.id === currentForm.vehicleId);
  const selectedDriver = drivers.find((driver) => driver.id === currentForm.driverId);
  const selectedSender = senders.find((item) => item.id === currentForm.senderId);
  const selectedRecipient = recipients.find((item) => item.id === currentForm.recipientId);
  const freightValue = parseFreightValue(currentForm.freightValue);
  const freightTonPrice = parseFreightValue(currentForm.freightTonPrice);
  const icmsPreview = freightIcmsPreview(
    selectedSender?.state,
    selectedRecipient?.state,
    currentForm.freightPricingMode === "fixed" ? freightValue : undefined,
  );
  const manualAssetAssignment = assetAssignmentMode === "manual_per_freight";
  const availableDrivers = drivers.filter((driver) =>
    isDriverAvailableForFreightMode(
      driver,
      currentForm.vehicleId,
      activeDriverIds,
      assetAssignmentMode,
    ),
  );
  const validCreate =
    !!selectedVehicle &&
    !!selectedDriver &&
    !!currentForm.senderId &&
    !!currentForm.recipientId &&
    !!currentForm.productId &&
    !!currentForm.freightPaymentType &&
    (!manualAssetAssignment || Boolean(currentForm.trailerId)) &&
    (currentForm.freightPricingMode === "fixed"
      ? Boolean(freightValue)
      : Boolean(freightTonPrice)) &&
    isVehicleAvailableForFreightMode(selectedVehicle, assetAssignmentMode);

  const selectVehicle = (vehicleId: string) => {
    if (!setForm) return;
    const vehicle = vehicles.find((item) => item.id === vehicleId);
    const linkedDriver =
      !manualAssetAssignment && vehicle?.driverId
        ? drivers.find((item) => item.id === vehicle.driverId)
        : undefined;
    const linkedTrailer =
      !manualAssetAssignment && vehicle?.trailerId
        ? trailers.find((item) => item.id === vehicle.trailerId)
        : undefined;

    setForm({
      ...currentForm,
      vehicleId,
      driverId: manualAssetAssignment ? currentForm.driverId : (linkedDriver?.id ?? ""),
      trailerId: manualAssetAssignment ? currentForm.trailerId : (linkedTrailer?.id ?? ""),
    });
  };

  if (mode === "detail" && demand) {
    return (
      <DemandDetailWorkspace
        demand={demand}
        onAdvance={onAdvance}
        onFinalCommand={onFinalCommand}
        onDocument={onDocument}
        onApproveNote={onApproveNote}
        onRejectNote={onRejectNote}
        onAddLongTripFreight={onAddLongTripFreight}
        smartflowPanel={smartflowPanel}
      />
    );
  }

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
      <div className="space-y-3">
        <Block
          step="1"
          icon={Building2}
          title="Dados do frete"
          subtitle="Origem, destino, produto e observações da operação."
        >
          {mode === "create" && setForm ? (
            <div className="grid gap-3 md:grid-cols-2">
              <SelectorField
                label="Remetente / origem"
                value={currentForm.senderId}
                onChange={(value) => setForm({ ...currentForm, senderId: value })}
                placeholder="Selecione o remetente"
                options={senders
                  .filter((s) => s.active)
                  .map((s) => ({ value: s.id, label: `${s.name} · ${s.city}/${s.state}` }))}
              />
              <SelectorField
                label="Destinatário / destino"
                value={currentForm.recipientId}
                onChange={(value) => setForm({ ...currentForm, recipientId: value })}
                placeholder="Selecione o destinatário"
                options={recipients
                  .filter((r) => r.active)
                  .map((r) => ({ value: r.id, label: `${r.name} · ${r.city}/${r.state}` }))}
              />
              <SelectorField
                label="Produto"
                value={currentForm.productId}
                onChange={(value) => setForm({ ...currentForm, productId: value })}
                placeholder="Selecione o produto"
                options={products
                  .filter((product) => product.active)
                  .map((product) => ({ value: product.id, label: product.name }))}
              />
              <Field label="Código">
                <div className="rounded-2xl border border-dashed border-border bg-surface-2/45 px-3 py-3 text-[12px] text-muted-foreground">
                  Gerado a partir do veículo vinculado
                </div>
              </Field>
              <Field label="Tipo de valor">
                <Select
                  value={currentForm.freightPricingMode}
                  onValueChange={(value) =>
                    setForm({ ...currentForm, freightPricingMode: value as FreightPricingMode })
                  }
                >
                  <SelectTrigger className="h-11 text-[13px]">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="fixed">Valor fixo</SelectItem>
                    <SelectItem value="per_ton">Valor por tonelada</SelectItem>
                  </SelectContent>
                </Select>
              </Field>
              <Field
                label={
                  currentForm.freightPricingMode === "per_ton"
                    ? "Valor da tonelada"
                    : "Valor do frete"
                }
              >
                <Input
                  value={
                    currentForm.freightPricingMode === "per_ton"
                      ? currentForm.freightTonPrice
                      : currentForm.freightValue
                  }
                  onChange={(event) =>
                    setForm({
                      ...currentForm,
                      [currentForm.freightPricingMode === "per_ton"
                        ? "freightTonPrice"
                        : "freightValue"]: event.target.value,
                    })
                  }
                  placeholder={
                    currentForm.freightPricingMode === "per_ton" ? "Ex.: 185,00" : "Ex.: 12500,00"
                  }
                  inputMode="decimal"
                  className="h-11"
                />
              </Field>
              <FreightTaxPreviewCard
                preview={icmsPreview}
                pricingMode={currentForm.freightPricingMode}
                className="md:col-span-2"
              />
              <FreightPaymentSelector
                value={currentForm.freightPaymentType}
                onChange={(value) => setForm({ ...currentForm, freightPaymentType: value })}
                senderName={senders.find((item) => item.id === currentForm.senderId)?.name}
                recipientName={recipients.find((item) => item.id === currentForm.recipientId)?.name}
                className="md:col-span-2"
              />
              <PaymentTermField
                value={currentForm.paymentTermDays}
                suggestedDays={suggestedPaymentTerm ?? null}
                onChange={(value) =>
                  setForm({ ...currentForm, paymentTermDays: value, paymentTermTouched: true })
                }
                className="md:col-span-2"
              />
              <Field label="Observações" className="md:col-span-2">
                <Textarea
                  value={currentForm.observations}
                  onChange={(event) =>
                    setForm({ ...currentForm, observations: event.target.value })
                  }
                  placeholder="Observações internas da operação..."
                />
              </Field>
            </div>
          ) : demand ? (
            <DetailGrid demand={demand} />
          ) : null}
        </Block>

        <Block
          step="2"
          icon={Truck}
          title="Veículo e motorista"
          subtitle="Recursos operacionais vinculados à demanda."
        >
          {mode === "create" && setForm ? (
            <div className="grid gap-3 md:grid-cols-2">
              <SelectorField
                label={manualAssetAssignment ? "Trator / placa" : "Veículo / placa"}
                value={currentForm.vehicleId}
                onChange={selectVehicle}
                placeholder={manualAssetAssignment ? "Selecione o trator" : "Selecione o veículo"}
                options={vehicles.map((v) => ({
                  value: v.id,
                  label: `${v.plate} · ${v.type} · ${v.city}/${v.state}`,
                  disabled: !isVehicleAvailableForFreightMode(v, assetAssignmentMode),
                }))}
              />
              <SelectorField
                label={manualAssetAssignment ? "Motorista" : "Motorista disponível"}
                value={currentForm.driverId}
                onChange={(value) => setForm({ ...currentForm, driverId: value })}
                placeholder="Selecione o motorista"
                options={availableDrivers.map((d) => ({
                  value: d.id,
                  label: `${d.name} · ${d.cnh || "CNH não informada"}`,
                }))}
              />
              <SelectorField
                label={manualAssetAssignment ? "Caçamba do frete" : "Caçamba"}
                value={currentForm.trailerId || "__none"}
                onChange={(value) =>
                  setForm({ ...currentForm, trailerId: value === "__none" ? "" : value })
                }
                placeholder="Selecione a caçamba"
                options={[
                  {
                    value: "__none",
                    label: manualAssetAssignment ? "Selecione uma caçamba" : "Sem caçamba",
                    disabled: manualAssetAssignment,
                  },
                  ...trailers.map((t) => ({
                    value: t.id,
                    label: `${t.identifier} · ${t.implementModel || t.type}`,
                    disabled: manualAssetAssignment
                      ? activeTrailerIds.has(t.id)
                      : !!t.vehicleId && t.vehicleId !== currentForm.vehicleId,
                  })),
                ]}
              />
              <Field label="Disponibilidade">
                <Availability
                  vehicle={selectedVehicle}
                  driver={selectedDriver}
                  assetAssignmentMode={assetAssignmentMode}
                />
              </Field>
            </div>
          ) : demand ? (
            <div className="grid gap-3 md:grid-cols-2">
              <SummaryTile label="Placa" value={demand.plate} icon={Truck} />
              <SummaryTile
                label="Motorista"
                value={demand.driver?.name ?? "Sem motorista"}
                icon={User}
              />
              <SummaryTile label="Tipo" value={demand.type} icon={ShieldCheck} />
              <SummaryTile
                label="Caçamba"
                value={demand.trailerLabel || demand.trailer?.identifier || "-"}
                icon={Container}
              />
            </div>
          ) : null}
        </Block>

        {demand && (
          <>
            <Block
              step="3"
              icon={RouteIcon}
              title="Etapa atual da rota"
              subtitle="Status, próximo passo e checklist operacional."
            >
              <StageActionPanel
                demand={demand}
                onAdvance={onAdvance}
                onFinalCommand={onFinalCommand}
              />
            </Block>
            <Block
              step="4"
              icon={FileText}
              title={
                demand.macroStage.id === "AGUARDANDO_CTE"
                  ? "Conferência da nota / CTE"
                  : "Nota fiscal"
              }
              subtitle={
                demand.macroStage.id === "AGUARDANDO_CTE"
                  ? "Confira a nota primeiro. Depois envie o CTE uma única vez."
                  : "Documento enviado pelo motorista para conferência."
              }
            >
              {demand.macroStage.id === "AGUARDANDO_CTE" ? (
                <AwaitingCtePanel
                  demand={demand}
                  onDocument={onDocument}
                  onApproveNote={onApproveNote}
                  onRejectNote={onRejectNote}
                />
              ) : (
                <DocumentPanel
                  demand={demand}
                  kind="note"
                  onDocument={onDocument}
                  onApproveNote={onApproveNote}
                  onRejectNote={onRejectNote}
                />
              )}
            </Block>
            {demand.macroStage.id !== "AGUARDANDO_CTE" ? (
              <Block
                step="5"
                icon={FileCheck2}
                title="CTE"
                subtitle="Geração, anexo e confirmação de liberação do motorista."
              >
                <DocumentPanel demand={demand} kind="cte" onDocument={onDocument} />
              </Block>
            ) : null}
            <Block
              step="6"
              icon={User}
              title="Confirmações do motorista"
              subtitle="Confirmação do CTE e da entrega."
            >
              <DriverConfirmations demand={demand} />
            </Block>
            <Block
              step="7"
              icon={History}
              title="Histórico da demanda"
              subtitle="Linha do tempo visual baseada na etapa atual e datas disponíveis."
            >
              <FreightTimeline demand={demand} />
            </Block>
          </>
        )}
      </div>

      <FreightSummaryPanel
        mode={mode}
        demand={demand}
        form={currentForm}
        vehicles={vehicles}
        drivers={drivers}
        senders={senders}
        recipients={recipients}
        products={products}
        validCreate={validCreate}
        attachmentsSlot={attachmentsSlot}
        onCreate={onCreate}
        onAdvance={onAdvance}
        onFinalCommand={onFinalCommand}
      />
    </div>
  );
}

function DemandDetailWorkspace({
  demand,
  onAdvance,
  onFinalCommand,
  onDocument,
  onApproveNote,
  onRejectNote,
  onAddLongTripFreight,
  smartflowPanel,
}: {
  demand: FreightDemand;
  onAdvance?: (demand: FreightDemand, explicitNext?: FreightStageId) => Promise<void>;
  onFinalCommand?: (demand: FreightDemand, command: FinalCommand) => Promise<void>;
  onDocument?: (demand: FreightDemand, kind: DocumentKind, file: File) => Promise<void>;
  onApproveNote?: (demand: FreightDemand) => Promise<void>;
  onRejectNote?: (demand: FreightDemand) => Promise<void>;
  onAddLongTripFreight?: (demand: FreightDemand) => void;
  smartflowPanel?: ReactNode;
}) {
  return (
    <div className="space-y-4">
      {onAddLongTripFreight && (
        <div className="rounded-2xl border border-primary/20 bg-primary/5 p-3">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="label-tiny">Tiro longo</p>
              <p className="mt-1 text-[13px] font-semibold text-muted-foreground">
                Adicione outro frete à rota atual deste motorista sem encerrar a viagem.
              </p>
            </div>
            <Button
              type="button"
              onClick={() => onAddLongTripFreight(demand)}
              className="h-9 shrink-0"
            >
              Adicionar frete à rota
            </Button>
          </div>
        </div>
      )}
      <ShareFreightPanel
        vehicleId={demand.id}
        freightId={demand.currentFreightId}
        freightCode={demand.code}
      />
      <DriverLinkPanel
        vehicleId={demand.id}
        freightId={demand.currentFreightId}
        freightCode={demand.code}
        ownership={demand.ownership}
        driverId={demand.driver?.id ?? demand.driverId}
        driverName={demand.driver?.name}
        driverPhone={demand.driver?.phone}
      />
      <DemandStageSection
        demand={demand}
        onAdvance={onAdvance}
        onFinalCommand={onFinalCommand}
        onDocument={onDocument}
        onApproveNote={onApproveNote}
        onRejectNote={onRejectNote}
      />
      {smartflowPanel}
      <DemandFooterSummary demand={demand} />
    </div>
  );
}

function DemandStageSection({
  demand,
  onAdvance,
  onFinalCommand,
  onDocument,
  onApproveNote,
  onRejectNote,
}: {
  demand: FreightDemand;
  onAdvance?: (demand: FreightDemand, explicitNext?: FreightStageId) => Promise<void>;
  onFinalCommand?: (demand: FreightDemand, command: FinalCommand) => Promise<void>;
  onDocument?: (demand: FreightDemand, kind: DocumentKind, file: File) => Promise<void>;
  onApproveNote?: (demand: FreightDemand) => Promise<void>;
  onRejectNote?: (demand: FreightDemand) => Promise<void>;
}) {
  // SmartFlow (Onda 3): a nota e conferida na secao Notas fiscais, com motivo e historico. Aqui so
  // o aviso; depois de todas aprovadas, o anexo do CT-e/MDF-e continua como hoje ate a Onda 4.
  if (smartflowNfeMode(demand) && NOTE_STAGES.has(demand.stage.id)) {
    const nfe = demand.smartflow?.docSummary.nfe ?? "pendente";
    if (nfe !== "aprovada") {
      return (
        <Block
          step="1"
          icon={nfe === "pendente" ? FileClock : SearchCheck}
          title={SMARTFLOW_NOTE_TITLE[nfe] ?? "Conferir notas fiscais"}
          subtitle={SMARTFLOW_NOTE_HINT[nfe] ?? SMARTFLOW_NOTE_HINT.em_conferencia}
        >
          <div
            data-smartflow-note-pointer={nfe}
            className="flex flex-col gap-3 rounded-2xl border border-border bg-surface-2/45 p-4 sm:flex-row sm:items-center sm:justify-between"
          >
            <p className="text-[12.5px] leading-relaxed text-muted-foreground">
              A conferência, a reprovação com motivo e o reenvio ficam na seção{" "}
              <strong className="text-foreground">Notas fiscais</strong> da Documentação SmartFlow,
              logo abaixo.
            </p>
            <Button
              variant="outline"
              className="shrink-0"
              onClick={() =>
                document
                  .getElementById("smartflow-nfe")
                  ?.scrollIntoView({ behavior: "smooth", block: "start" })
              }
            >
              <FileText className="size-4" />
              Ir para as notas fiscais
            </Button>
          </div>
        </Block>
      );
    }
    return (
      <Block
        step="1"
        icon={FileCheck2}
        title="Enviar CT-e/MDF-e"
        subtitle="As notas fiscais foram aprovadas. Anexe o CT-e/MDF-e para liberar a confirmação do motorista."
      >
        <DocumentPanel demand={demand} kind="cte" onDocument={onDocument} />
      </Block>
    );
  }

  if (demand.stage.id === "NOTA_EM_CONFERENCIA") {
    return (
      <Block
        step="1"
        icon={FileText}
        title="Conferir nota fiscal"
        subtitle="Veja o arquivo enviado pelo motorista e aprove ou reprove."
      >
        <AwaitingCtePanel
          demand={demand}
          onDocument={onDocument}
          onApproveNote={onApproveNote}
          onRejectNote={onRejectNote}
        />
      </Block>
    );
  }

  if (demand.stage.id === "NOTA_APROVADA_AG_CTE") {
    return (
      <Block
        step="1"
        icon={FileCheck2}
        title="Enviar CT-e/MDF-e"
        subtitle="A nota ja foi aprovada. Anexe o CT-e/MDF-e para liberar a confirmacao do motorista."
      >
        <AwaitingCtePanel
          demand={demand}
          onDocument={onDocument}
          onApproveNote={onApproveNote}
          onRejectNote={onRejectNote}
        />
      </Block>
    );
  }

  if (demand.stage.id === "CTE_GERADA_AG_CONFIRMACAO_MOTORISTA") {
    return (
      <Block
        step="1"
        icon={Send}
        title="Aguardando motorista"
        subtitle="CT-e/MDF-e enviado. O motorista precisa confirmar o recebimento no app."
      >
        <div className="space-y-3">
          <DocumentPanel demand={demand} kind="cte" />
          <StageActionPanel demand={demand} onAdvance={onAdvance} onFinalCommand={onFinalCommand} />
        </div>
      </Block>
    );
  }

  if (demand.stage.id === "AGUARDANDO_NOTA") {
    return (
      <Block
        step="1"
        icon={FileText}
        title="Aguardando nota fiscal"
        subtitle="Assim que o motorista enviar a nota, ela entrara em conferencia."
      >
        <DocumentPanel demand={demand} kind="note" onDocument={onDocument} />
      </Block>
    );
  }

  if (canShowFinalCommands(demand)) {
    return (
      <Block
        step="1"
        icon={CheckCircle2}
        title="Finalizar operacao"
        subtitle="Escolha o proximo comando operacional para o veiculo."
      >
        <StageActionPanel demand={demand} onAdvance={onAdvance} onFinalCommand={onFinalCommand} />
      </Block>
    );
  }

  return (
    <Block
      step="1"
      icon={RouteIcon}
      title={demand.stage.label}
      subtitle="Acompanhe somente a acao necessaria para esta etapa."
    >
      <StageActionPanel demand={demand} onAdvance={onAdvance} onFinalCommand={onFinalCommand} />
    </Block>
  );
}

function DemandFooterSummary({ demand }: { demand: FreightDemand }) {
  return (
    <div className="rounded-2xl border border-border bg-surface-2/45 p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <FreightStatusBadge stage={demand.stage} />
        <MicroStatusBadge status={demand.microStatus} />
      </div>
      <div className="grid gap-3 md:grid-cols-4">
        <SummaryRow label="Veiculo" value={demand.plate} />
        <SummaryRow label="Motorista" value={demand.driver?.name ?? "-"} />
        <SummaryRow
          label="Origem"
          value={demand.sender ? `${demand.sender.city}/${demand.sender.state}` : "-"}
        />
        <SummaryRow
          label="Destino"
          value={demand.recipient ? `${demand.recipient.city}/${demand.recipient.state}` : "-"}
        />
        <SummaryRow label="Produto" value={demand.product?.name ?? "-"} />
        <SummaryRow
          label={demand.freightPricingMode === "per_ton" ? "Preço" : "Valor"}
          value={pricingSummary(
            demand.freightPricingMode ?? "fixed",
            demand.freightValue,
            demand.freightTonPrice,
          )}
        />
        <SummaryRow label="Nota" value={noteLabel(demand)} />
        <SummaryRow label="CTE" value={cteLabel(demand)} />
      </div>
    </div>
  );
}

function FreightSummaryPanel({
  mode,
  demand,
  form,
  vehicles,
  drivers,
  senders,
  recipients,
  products,
  validCreate,
  attachmentsSlot,
  onCreate,
  onAdvance,
  onFinalCommand,
}: {
  mode: DemandMode;
  demand?: FreightDemand;
  form: FreightFormState;
  vehicles: Vehicle[];
  drivers: Driver[];
  senders: Sender[];
  recipients: Recipient[];
  products: Product[];
  validCreate: boolean;
  attachmentsSlot?: ReactNode;
  onCreate?: () => void;
  onAdvance?: (demand: FreightDemand, explicitNext?: FreightStageId) => Promise<void>;
  onFinalCommand?: (demand: FreightDemand, command: FinalCommand) => Promise<void>;
}) {
  const vehicle = vehicles.find((item) => item.id === form.vehicleId);
  const driver = drivers.find((item) => item.id === form.driverId);
  const sender = senders.find((item) => item.id === form.senderId);
  const recipient = recipients.find((item) => item.id === form.recipientId);
  const product = products.find((item) => item.id === form.productId);
  const freightValue = parseFreightValue(form.freightValue);
  const freightTonPrice = parseFreightValue(form.freightTonPrice);
  const driverStep = demand ? nextDriverStepTarget(demand) : null;
  const summaryDriver = mode === "create" ? driver : demand?.driver;
  const whatsappUrl = buildWhatsAppUrl(summaryDriver?.phone);

  return (
    <aside className="premium-card self-start overflow-hidden xl:sticky xl:top-4">
      <div className="border-b border-border/80 bg-surface/35 px-5 py-4">
        <div className="label-tiny">Resumo lateral</div>
        <h2 className="mt-1 text-[18px] font-extrabold text-foreground">
          {mode === "create" ? "Novo despacho" : demand?.code}
        </h2>
      </div>
      <div className="space-y-3 p-5">
        {mode === "create" ? (
          <>
            <SummaryRow label="Veículo" value={vehicle?.plate ?? "-"} />
            <SummaryRow label="Motorista" value={driver?.name ?? "-"} />
            <SummaryRow label="Origem" value={sender ? `${sender.city}/${sender.state}` : "-"} />
            <SummaryRow
              label="Destino"
              value={recipient ? `${recipient.city}/${recipient.state}` : "-"}
            />
            <SummaryRow label="Produto" value={product?.name ?? "-"} />
            <SummaryRow
              label={form.freightPricingMode === "per_ton" ? "Preço" : "Valor"}
              value={pricingSummary(form.freightPricingMode, freightValue, freightTonPrice)}
            />
            <CheckLine ok={!!vehicle} label="Veículo selecionado" />
            <CheckLine ok={!!driver} label="Motorista disponível selecionado" />
            <CheckLine ok={!!sender} label="Remetente ativo" />
            <CheckLine ok={!!recipient} label="Destinatário ativo" />
            <CheckLine ok={!!product} label="Produto informado" />
            {attachmentsSlot}
            <Button className="mt-2 h-12 w-full" disabled={!validCreate} onClick={onCreate}>
              Criar frete <ArrowRight className="size-4" />
            </Button>
          </>
        ) : demand ? (
          <>
            <FreightStatusBadge stage={demand.stage} />
            <MicroStatusBadge status={demand.microStatus} />
            <SummaryRow label="Motorista" value={demand.driver?.name ?? "-"} />
            <SummaryRow label="Veículo" value={demand.plate} />
            <SummaryRow
              label="Origem"
              value={demand.sender ? `${demand.sender.city}/${demand.sender.state}` : "-"}
            />
            <SummaryRow
              label="Destino"
              value={demand.recipient ? `${demand.recipient.city}/${demand.recipient.state}` : "-"}
            />
            <SummaryRow label="Produto" value={demand.product?.name ?? "-"} />
            <SummaryRow
              label={demand.freightPricingMode === "per_ton" ? "Preço" : "Valor"}
              value={pricingSummary(
                demand.freightPricingMode ?? "fixed",
                demand.freightValue,
                demand.freightTonPrice,
              )}
            />
            <SummaryRow label="Nota" value={noteLabel(demand)} />
            <SummaryRow label="CTE" value={cteLabel(demand)} />
            <div className="border-t border-border/80 pt-3">
              <CheckLine ok={freightStageIndex(demand.stage.id) >= 0} label="Frete criado" />
              <CheckLine ok={!!demand.driverId} label="Motorista vinculado" />
              <CheckLine
                ok={!!demand.documents.note || freightStageIndex(demand.stage.id) < 2}
                label="Nota encaminhada quando exigida"
              />
              <CheckLine
                ok={!!demand.documents.cte || freightStageIndex(demand.stage.id) < 4}
                label="CTE anexado quando exigido"
              />
            </div>
            {canShowFinalCommands(demand) ? (
              <div className="grid gap-2">
                <Button
                  className="h-11 w-full"
                  onClick={() => onFinalCommand?.(demand, "PRONTO_NOVO_FRETE")}
                >
                  Atribuir a novo frete
                </Button>
                <Button
                  className="h-11 w-full"
                  variant="outline"
                  onClick={() => onFinalCommand?.(demand, "RETORNO_SOLICITADO")}
                >
                  Solicitar retorno
                </Button>
              </div>
            ) : (
              <div className="space-y-2">
                {driverStep ? (
                  <Button className="mt-2 h-12 w-full" onClick={() => onAdvance?.(demand)}>
                    Registrar: {driverStep.label}
                    <ArrowRight className="size-4" />
                  </Button>
                ) : null}
                {whatsappUrl ? (
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-success/30 bg-success/12 px-4 text-[13px] font-bold text-success transition hover:bg-success/18"
                  >
                    <MessageCircle className="size-4" />
                    Chamar motorista no WhatsApp
                  </a>
                ) : (
                  <div className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-2xl border border-border bg-surface-2/45 px-4 text-[12px] font-semibold text-muted-foreground">
                    <MessageCircle className="size-4" />
                    Motorista sem telefone cadastrado
                  </div>
                )}
              </div>
            )}
          </>
        ) : null}
      </div>
    </aside>
  );
}

function StageActionPanel({
  demand,
  onAdvance,
  onFinalCommand,
}: {
  demand: FreightDemand;
  onAdvance?: (demand: FreightDemand, explicitNext?: FreightStageId) => Promise<void>;
  onFinalCommand?: (demand: FreightDemand, command: FinalCommand) => Promise<void>;
}) {
  const driverStep = nextDriverStepTarget(demand);
  if (canShowFinalCommands(demand)) {
    return (
      <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-center">
        <div className="rounded-2xl border border-border bg-surface-2/45 p-4">
          <FreightStatusBadge stage={demand.stage} />
          <div className="mt-2">
            <MicroStatusBadge status={demand.microStatus} />
          </div>
          <p className="mt-3 text-[13px] text-muted-foreground">
            Entrega confirmada. Escolha se a operação será reaproveitada em novo frete ou se deve
            retornar.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 md:flex-col">
          <Button onClick={() => onFinalCommand?.(demand, "PRONTO_NOVO_FRETE")}>
            Atribuir a novo frete
          </Button>
          <Button variant="outline" onClick={() => onFinalCommand?.(demand, "RETORNO_SOLICITADO")}>
            Solicitar retorno
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-center">
      <div className="rounded-2xl border border-border bg-surface-2/45 p-4">
        <FreightStatusBadge stage={demand.stage} />
        <span className="ml-2 inline-block">
          <MicroStatusBadge status={demand.microStatus} />
        </span>
        <p className="mt-3 text-[13px] text-muted-foreground">{demand.stage.description}</p>
        <div className="mt-3 text-[12px] font-semibold text-foreground">
          {driverStep
            ? `Próximo passo do motorista: ${driverStep.label}. Sem o app, registre com a fonte da informação.`
            : "Sem passo do motorista pendente nesta etapa."}
        </div>
      </div>
      {driverStep ? (
        <Button onClick={() => onAdvance?.(demand)} className="h-11">
          Registrar etapa
        </Button>
      ) : null}
    </div>
  );
}

function DocumentPanel({
  demand,
  kind,
  onDocument,
  onApproveNote,
  onRejectNote,
}: {
  demand: FreightDemand;
  kind: DocumentKind;
  onDocument?: (demand: FreightDemand, kind: DocumentKind, file: File) => Promise<void>;
  onApproveNote?: (demand: FreightDemand) => Promise<void>;
  onRejectNote?: (demand: FreightDemand) => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const document = kind === "note" ? demand.documents.note : demand.documents.cte;
  const driverMessage =
    kind === "cte"
      ? [
          `CT-e/foto da viagem ${demand.plate}.`,
          `Origem: ${demand.sender ? `${demand.sender.city}/${demand.sender.state}` : "-"}.`,
          `Destino: ${
            demand.recipient ? `${demand.recipient.city}/${demand.recipient.state}` : "-"
          }.`,
          "Arquivo separado no sistema para envio.",
        ].join("\n")
      : undefined;
  const whatsappUrl = kind === "cte" ? buildWhatsAppUrl(demand.driver?.phone, driverMessage) : null;
  const cteReady = isNoteApproved(demand);
  const enabled =
    kind === "note"
      ? freightStageIndex(demand.stage.id) >= freightStageIndex("AGUARDANDO_NOTA")
      : cteReady;

  const handleChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !onDocument) return;

    setUploading(true);
    try {
      await onDocument(demand, kind, file);
    } catch (error) {
      console.error("[gestao-frota] document upload failed", {
        kind,
        vehicleId: demand.id,
        freightId: demand.currentFreightId,
        message: error instanceof Error ? error.message : String(error),
      });
      toast.error(
        kind === "cte"
          ? "Nao foi possivel anexar o CT-e. Tente novamente."
          : "Nao foi possivel anexar a nota. Tente novamente.",
      );
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-center">
      <div className="rounded-2xl border border-border bg-surface-2/45 p-4">
        <div className="flex flex-wrap items-center gap-2">
          <DocumentBadge demand={demand} kind={kind} />
          {document && (
            <span className="text-[12px] text-muted-foreground">
              {formatRelative(document.uploadedAt)}
            </span>
          )}
        </div>
        <div className="mt-3 text-[13px] font-semibold text-foreground">
          {document?.name ?? "Nenhum arquivo anexado"}
        </div>
        <p className="mt-1 text-[12px] text-muted-foreground">
          {kind === "note"
            ? "Anexe a nota para liberar a conferência."
            : "Anexe o CTE após aprovação da nota."}
        </p>
        {document?.url && (
          <a
            href={document.url}
            target="_blank"
            rel="noreferrer"
            className="mt-3 inline-flex items-center gap-1.5 text-[12px] font-bold text-primary"
          >
            <Download className="size-3.5" />
            Abrir arquivo
          </a>
        )}
      </div>
      <div className="flex flex-wrap gap-2 md:flex-col">
        {onDocument ? (
          <>
            <input
              ref={inputRef}
              type="file"
              accept="image/*,.pdf,.xml"
              className="hidden"
              onChange={(event) => void handleChange(event)}
            />
            <Button
              variant="outline"
              disabled={!enabled || uploading}
              onClick={() => inputRef.current?.click()}
            >
              {uploading ? (
                <RefreshCw className="size-4 animate-spin" />
              ) : (
                <Upload className="size-4" />
              )}
              {uploading ? "Anexando..." : document ? "Substituir" : "Anexar"}
            </Button>
          </>
        ) : null}
        {kind === "cte" &&
          (whatsappUrl ? (
            <a
              href={whatsappUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex h-10 items-center justify-center gap-2 rounded-2xl border border-success/30 bg-success/12 px-4 text-[13px] font-bold text-success transition hover:bg-success/18"
            >
              <Send className="size-4" />
              Enviar ao motorista
            </a>
          ) : (
            <div className="inline-flex h-10 items-center justify-center rounded-2xl border border-border bg-muted/50 px-4 text-[12px] font-bold text-muted-foreground">
              Motorista sem telefone
            </div>
          ))}
        {kind === "note" &&
          (demand.stage.id === "NOTA_EM_CONFERENCIA" || document?.status === "rejeitado") && (
            <>
              <Button onClick={() => onApproveNote?.(demand)}>
                <CheckCircle2 className="size-4" />
                Aprovar nota
              </Button>
              <Button variant="outline" onClick={() => onRejectNote?.(demand)}>
                <XCircle className="size-4" />
                Reprovar nota
              </Button>
            </>
          )}
      </div>
    </div>
  );
}

function AwaitingCtePanel({
  demand,
  onDocument,
  onApproveNote,
  onRejectNote,
}: {
  demand: FreightDemand;
  onDocument?: (demand: FreightDemand, kind: DocumentKind, file: File) => Promise<void>;
  onApproveNote?: (demand: FreightDemand) => Promise<void>;
  onRejectNote?: (demand: FreightDemand) => Promise<void>;
}) {
  const note = demand.documents.note;
  const noteIsImage = Boolean(note?.mimeType?.startsWith("image/") && note?.url);
  const noteStatus = String(note?.status ?? "").toLowerCase();
  const noteRejected = ["rejeitado", "rejected"].includes(noteStatus);
  // Aprovada só pela conferência da expedição. A nota enviada pelo app chega em "aguardando CT-e"
  // ainda em conferência e precisa ser aprovada antes do CT-e/MDF-e.
  const noteApproved = isNoteApproved(demand);

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border bg-surface-2/45 p-4">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <DocumentBadge demand={demand} kind="note" />
          {note?.uploadedAt ? (
            <span className="text-[12px] text-muted-foreground">
              {formatRelative(note.uploadedAt)}
            </span>
          ) : null}
        </div>
        {noteIsImage ? (
          <a href={note?.url} target="_blank" rel="noreferrer">
            <img
              src={note?.url}
              alt={note?.name ?? "Nota fiscal"}
              className="h-[360px] w-full rounded-2xl border border-border object-contain bg-white"
            />
          </a>
        ) : note?.url ? (
          <a
            href={note.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 text-[13px] font-bold text-primary"
          >
            <Eye className="size-4" />
            Abrir nota fiscal
          </a>
        ) : (
          <div className="rounded-2xl border border-dashed border-border p-6 text-sm text-muted-foreground">
            Nenhuma nota fiscal anexada.
          </div>
        )}
        {!noteApproved ? (
          <div className="mt-4 flex flex-wrap gap-2">
            <Button onClick={() => onApproveNote?.(demand)} disabled={!note}>
              <CheckCircle2 className="size-4" />
              Aprovar nota
            </Button>
            <Button variant="outline" onClick={() => onRejectNote?.(demand)} disabled={!note}>
              <XCircle className="size-4" />
              Reprovar nota
            </Button>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-success/25 bg-success/10 px-3 py-1.5 text-[12px] font-bold text-success">
              Nota aprovada
            </span>
            <Button variant="outline" onClick={() => onRejectNote?.(demand)} disabled={!note}>
              <XCircle className="size-4" />
              Reprovar nota
            </Button>
          </div>
        )}
      </div>

      {noteApproved ? (
        <DocumentPanel demand={demand} kind="cte" onDocument={onDocument} />
      ) : noteRejected || !note ? (
        <div className="space-y-3">
          <div className="rounded-2xl border border-border bg-surface-2/45 p-4 text-[12.5px] text-muted-foreground">
            {noteRejected
              ? "Nota reprovada. Aguarde o motorista reenviar a foto ou anexe a nota recebida por outro canal."
              : "Sem nota fiscal neste frete. Anexe a nota recebida para conferência."}
          </div>
          {onDocument ? (
            <DocumentPanel demand={demand} kind="note" onDocument={onDocument} />
          ) : null}
        </div>
      ) : (
        <div className="rounded-2xl border border-border bg-surface-2/45 p-4 text-[12.5px] text-muted-foreground">
          Aprove a nota para liberar o envio do CTE.
        </div>
      )}
    </div>
  );
}

function DriverConfirmations({ demand }: { demand: FreightDemand }) {
  const cteConfirmed = freightStageIndex(demand.stage.id) >= freightStageIndex("EM_ROTA_ENTREGA");
  const deliveryConfirmed =
    freightStageIndex(demand.stage.id) >= freightStageIndex("ENTREGUE_AG_FINALIZACAO");
  return (
    <div className="grid gap-2 md:grid-cols-2">
      <CheckLine ok={cteConfirmed} label="Motorista confirmou recebimento/liberação do CTE" />
      <CheckLine ok={deliveryConfirmed} label="Motorista confirmou entrega" />
    </div>
  );
}

function FreightTimeline({ demand }: { demand: FreightDemand }) {
  const current = freightStageIndex(demand.stage.id);
  return (
    <div className="space-y-2">
      {FREIGHT_STAGES.map((stage, index) => {
        const done = index <= current;
        const Icon = done ? CheckCircle2 : XCircle;
        return (
          <div
            key={stage.id}
            className="flex gap-3 rounded-2xl border border-border bg-surface-2/45 p-3"
          >
            <div
              className={cn(
                "flex size-8 shrink-0 items-center justify-center rounded-xl border",
                done
                  ? "border-primary/25 bg-primary/10 text-primary"
                  : "border-border bg-muted/40 text-muted-foreground",
              )}
            >
              <Icon className="size-4" />
            </div>
            <div className="min-w-0">
              <div className="text-[12.5px] font-bold text-foreground">{stage.label}</div>
              <div className="mt-1 text-[11.5px] text-muted-foreground">
                {done
                  ? index === current
                    ? `Etapa atual · ${formatRelative(demand.updatedAt)}`
                    : "Concluído no fluxo"
                  : "Pendente"}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Block({
  step,
  icon: Icon,
  title,
  subtitle,
  children,
}: {
  step: string;
  icon: LucideIcon;
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  return (
    <section className="premium-card overflow-hidden">
      <div className="flex items-start gap-3 border-b border-border/80 bg-surface/35 px-4 py-4">
        <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl border border-primary/25 bg-primary/10 font-sans text-[12px] font-black text-primary">
          {step}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <Icon className="size-4 text-primary" />
            <h3 className="text-[15px] font-extrabold text-foreground">{title}</h3>
          </div>
          <p className="mt-1 text-[12px] text-muted-foreground">{subtitle}</p>
        </div>
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

function FreightPaymentSelector({
  value,
  onChange,
  senderName,
  recipientName,
  className,
}: {
  value: FreightPaymentType | "";
  onChange: (value: FreightPaymentType) => void;
  senderName?: string;
  recipientName?: string;
  className?: string;
}) {
  const payerName = value === "CIF" ? senderName : value === "FOB" ? recipientName : undefined;

  return (
    <div className={cn("space-y-2", className)}>
      <div className="label-tiny">Responsabilidade pelo frete</div>
      <div className="grid grid-cols-2 gap-2">
        {(
          [
            ["CIF", "Embarcador paga"],
            ["FOB", "Destinatário paga"],
          ] as const
        ).map(([option, description]) => (
          <button
            key={option}
            type="button"
            onClick={() => onChange(option)}
            className={cn(
              "min-h-16 rounded-2xl border px-3 py-2 text-left transition",
              value === option
                ? "border-primary/50 bg-primary/10 text-primary"
                : "border-border bg-surface-2/55 text-foreground hover:border-primary/30",
            )}
          >
            <span className="block text-[13px] font-black">{option}</span>
            <span className="mt-0.5 block text-[11px] font-semibold text-muted-foreground">
              {description}
            </span>
          </button>
        ))}
      </div>
      {value ? (
        <div className="rounded-xl border border-primary/20 bg-primary/5 px-3 py-2 text-[12px]">
          <span className="font-bold text-foreground">
            {value} - {value === "CIF" ? "Embarcador paga" : "Destinatário paga"}
          </span>
          <span className="ml-2 text-muted-foreground">
            Pagador: {payerName ?? "selecione a empresa"}
          </span>
        </div>
      ) : (
        <p className="text-[11px] font-semibold text-muted-foreground">
          Selecione CIF ou FOB para identificar o pagador automaticamente.
        </p>
      )}
    </div>
  );
}

const PAYMENT_TERM_OPTIONS = [
  { label: "À vista", value: "0" },
  { label: "7 dias", value: "7" },
  { label: "15 dias", value: "15" },
  { label: "21 dias", value: "21" },
  { label: "28 dias", value: "28" },
  { label: "30 dias", value: "30" },
  { label: "45 dias", value: "45" },
  { label: "60 dias", value: "60" },
] as const;

function PaymentTermField({
  value,
  suggestedDays,
  onChange,
  className,
}: {
  value: string;
  suggestedDays: number | null;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <Field label="Prazo de pagamento" className={className}>
      <div className="space-y-2">
        <div className="flex flex-wrap gap-2">
          {PAYMENT_TERM_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => onChange(option.value)}
              className={cn(
                "h-9 rounded-full border px-3 text-[12px] font-bold transition",
                value === option.value
                  ? "border-primary/55 bg-primary text-primary-foreground"
                  : "border-border bg-surface-2/55 text-muted-foreground hover:border-primary/30 hover:text-foreground",
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
        <Input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Personalizado em dias"
          inputMode="numeric"
          className="h-11"
        />
        <p className="text-[11px] font-semibold text-muted-foreground">
          {suggestedDays === null
            ? "Sem padrão encontrado. O financeiro poderá revisar o vencimento depois."
            : `Sugestão automática: ${suggestedDays === 0 ? "à vista" : `${suggestedDays} dias`}.`}
        </p>
      </div>
    </Field>
  );
}

function SelectorField({
  label,
  value,
  onChange,
  placeholder,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  options: { value: string; label: string; disabled?: boolean }[];
}) {
  return (
    <Field label={label}>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="h-11 text-[13px]">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <div className="label-tiny mb-2">{label}</div>
      {children}
    </div>
  );
}

function DetailGrid({ demand }: { demand: FreightDemand }) {
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <SummaryTile label="Código" value={demand.code} icon={ClipboardCheck} />
      <SummaryTile label="Remetente" value={demand.sender?.name ?? "-"} icon={Building2} />
      <SummaryTile label="Destinatário" value={demand.recipient?.name ?? "-"} icon={PackageCheck} />
      <SummaryTile label="Produto" value={demand.product?.name ?? "-"} icon={PackageCheck} />
      <SummaryTile label="Cidade atual" value={`${demand.city}/${demand.state}`} icon={MapPin} />
      <SummaryTile
        label="Criado em"
        value={demand.createdAt ? formatRelative(demand.createdAt) : "-"}
        icon={History}
      />
    </div>
  );
}

function SummaryTile({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: ReactNode;
  icon: LucideIcon;
}) {
  return (
    <div className="rounded-2xl border border-border bg-surface-2/45 p-3">
      <div className="flex items-center gap-2 text-muted-foreground">
        <Icon className="size-3.5 text-primary" />
        <span className="label-tiny">{label}</span>
      </div>
      <div className="mt-2 break-words text-[13px] font-bold text-foreground">{value}</div>
    </div>
  );
}

function SummaryRow({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 rounded-2xl border border-border bg-surface-2/45 px-3 py-2.5 text-[12.5px] sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
      <span className="label-tiny shrink-0">{label}</span>
      <span className="min-w-0 break-words font-semibold sm:max-w-[64%] sm:text-right">
        {value}
      </span>
    </div>
  );
}

function CheckLine({ ok, label }: { ok: boolean; label: string }) {
  const Icon = ok ? CheckCircle2 : XCircle;
  return (
    <div
      className={cn(
        "flex items-center gap-2 rounded-2xl bg-surface-2/45 px-3 py-2 text-[12px]",
        ok ? "text-success" : "text-muted-foreground",
      )}
    >
      <Icon className="size-3.5 shrink-0" />
      <span>{label}</span>
    </div>
  );
}

function FreightStatusBadge({ stage }: { stage: FreightStage }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-1 font-sans text-[10px] font-bold uppercase leading-none tracking-[0.12em]",
        TONE_CLASS[stage.tone],
      )}
    >
      {stage.shortLabel}
    </span>
  );
}

function MicroStatusBadge({ status }: { status: MicroStatus }) {
  const urgent = isUrgentMicroStatus(status);
  const critical = status.label.toLowerCase() === "nota reenviada";

  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2 py-0.5 font-sans text-[9.5px] font-bold uppercase leading-none tracking-[0.1em]",
        critical
          ? "animate-[pulse_0.6s_ease-in-out_infinite] border-destructive/55 bg-destructive/20 text-destructive ring-1 ring-destructive/30"
          : urgent
            ? "animate-pulse border-destructive/45 bg-destructive/15 text-destructive ring-1 ring-destructive/25"
            : TONE_CLASS[status.tone],
      )}
    >
      {status.label}
    </span>
  );
}

function isUrgentMicroStatus(status: MicroStatus) {
  const label = status.label.toLowerCase();
  return (
    status.urgent ||
    label === "parado aguardando comando" ||
    label === "aguardando ct-e" ||
    label === "aguardando cte"
  );
}

function DocumentBadge({ demand, kind }: { demand: FreightDemand; kind?: DocumentKind }) {
  const note = demand.documents.note;
  const cte = demand.documents.cte;
  const label =
    kind === "note"
      ? noteLabel(demand)
      : kind === "cte"
        ? cteLabel(demand)
        : cte
          ? "CTE anexado"
          : note?.status === "aprovado"
            ? "Nota aprovada"
            : note
              ? "Nota recebida"
              : "Sem nota";
  const tone = cte || note?.status === "aprovado" ? "primary" : note ? "warning" : "muted";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-1 font-sans text-[10px] font-bold uppercase leading-none tracking-[0.12em]",
        TONE_CLASS[tone],
      )}
    >
      {label}
    </span>
  );
}

function EmptyState({ title, compact }: { title: string; compact?: boolean }) {
  return (
    <div
      className={cn(
        "flex items-center justify-center rounded-2xl border border-dashed border-border bg-surface-2/35 text-center text-[12px] font-semibold text-muted-foreground",
        compact ? "min-h-28" : "min-h-40",
      )}
    >
      {title}
    </div>
  );
}

function IconButton({
  title,
  icon: Icon,
  onClick,
}: {
  title: string;
  icon: LucideIcon;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className="inline-flex size-8 items-center justify-center rounded-xl text-muted-foreground transition hover:bg-primary/10 hover:text-primary"
    >
      <Icon className="size-3.5" />
    </button>
  );
}

function Availability({
  vehicle,
  driver,
  assetAssignmentMode,
}: {
  vehicle?: Vehicle;
  driver?: Driver;
  assetAssignmentMode: AssetAssignmentMode;
}) {
  const vehicleOk = vehicle
    ? isVehicleAvailableForFreightMode(vehicle, assetAssignmentMode)
    : false;
  const driverOk = driver ? driver.active : false;
  return (
    <div className="space-y-2">
      <CheckLine
        ok={vehicleOk}
        label={vehicle ? "Veículo apto para operação" : "Selecione o veículo"}
      />
      <CheckLine
        ok={driverOk}
        label={driver ? "Motorista ativo e disponível" : "Selecione o motorista"}
      />
    </div>
  );
}

function situacaoOf(
  situation: VehicleSituation,
  status: VehicleStatus,
  hasDriver: boolean,
): Exclude<Situacao, "all"> {
  if (!hasDriver) return "sem-vinculo";
  if (isAvailableVehicleSituation(situation) || situation === "parado") return "parado";
  if (situation === "em-rota") return "operacao";
  if (situation === "quebrado") return "quebrado";
  if (situation === "manutencao") return "manutencao";
  if (status === "parado-quebrado") return "quebrado";
  if (status === "manutencao") return "manutencao";
  if (statusGroup(status) === "operacao") return "operacao";
  return "parado";
}

function isVehicleAvailableForFreight(
  vehicle: Pick<Vehicle, "currentFreightId" | "situation" | "status">,
) {
  if (vehicle.currentFreightId) return false;
  return isAvailableVehicleSituation(vehicle.situation) || isAvailableVehicleStatus(vehicle.status);
}

function isVehicleAvailableForFreightMode(
  vehicle: Pick<Vehicle, "currentFreightId" | "situation" | "status"> | undefined,
  assetAssignmentMode: AssetAssignmentMode,
) {
  if (!vehicle || vehicle.currentFreightId) return false;
  if (assetAssignmentMode !== "manual_per_freight") return isVehicleAvailableForFreight(vehicle);
  if (isAvailableVehicleSituation(vehicle.situation) || isAvailableVehicleStatus(vehicle.status)) {
    return true;
  }
  return vehicle.situation === "parado" && vehicle.status === "parado-aguardando-comando";
}

function canShowFinalCommands(demand: Pick<FreightDemand, "macroStage" | "status">) {
  return (
    demand.macroStage.id === "ROTA_FINALIZADA" && demand.status === "parado-aguardando-comando"
  );
}

function availableStatusForVehicle(vehicle: Pick<Vehicle, "situation" | "status">): VehicleStatus {
  if (vehicle.situation === "disponivel-patio") return "disponivel-patio";
  if (vehicle.situation === "disponivel-oficina") return "disponivel-oficina";
  return vehicle.status;
}

function isDriverAvailable(driver: Driver, vehicleId: string, activeDriverIds: Set<string>) {
  if (!driver.active) return false;
  if (activeDriverIds.has(driver.id)) return false;
  if (driver.vehicleId && driver.vehicleId !== vehicleId) return false;
  return true;
}

function isDriverAvailableForFreightMode(
  driver: Driver,
  vehicleId: string,
  activeDriverIds: Set<string>,
  assetAssignmentMode: AssetAssignmentMode,
) {
  if (assetAssignmentMode === "manual_per_freight") {
    return driver.active && !activeDriverIds.has(driver.id);
  }
  return isDriverAvailable(driver, vehicleId, activeDriverIds);
}

const NOTE_STAGES = new Set<FreightStageId>([
  "AGUARDANDO_NOTA",
  "NOTA_EM_CONFERENCIA",
  "NOTA_APROVADA_AG_CTE",
]);

const SMARTFLOW_NOTE_TITLE: Record<string, string> = {
  pendente: "Aguardando nota fiscal",
  recebida: "Conferir notas fiscais",
  em_conferencia: "Conferir notas fiscais",
  reprovada: "Nota fiscal reprovada",
};

const SMARTFLOW_NOTE_HINT: Record<string, string> = {
  pendente: "O motorista envia pelo app, ou anexe o XML, o PDF ou a foto na seção Notas fiscais.",
  recebida: "Confira cada NF-e e aprove ou reprove com o motivo.",
  em_conferencia: "Confira cada NF-e e aprove ou reprove com o motivo.",
  reprovada: "Aguarde a nova versão do motorista ou anexe a nota recebida por outro canal.",
};

/** SmartFlow ligado e NF-e exigida: a nota e conferida na secao Notas fiscais (Onda 3). */
function smartflowNfeMode(demand: Pick<FreightDemand, "smartflow">) {
  return !!demand.smartflow && demand.smartflow.requirements.nfe !== false;
}

function isNoteApproved(demand: Pick<FreightDemand, "documents" | "smartflow">) {
  // Com o SmartFlow vale a conferencia de todas as NF-e do frete, nao so o ultimo anexo.
  if (smartflowNfeMode(demand)) return demand.smartflow?.docSummary.nfe === "aprovada";
  return demand.documents.note?.status === "aprovado";
}

function noteLabel(demand: FreightDemand) {
  if (smartflowNfeMode(demand)) {
    const nfe = demand.smartflow?.docSummary.nfe;
    if (nfe === "aprovada") return "Aprovada";
    if (nfe === "reprovada") return "Reprovada";
    if (nfe === "recebida" || nfe === "em_conferencia") return "Em conferência";
    return "Pendente";
  }
  if (demand.documents.note?.status === "aprovado") return "Aprovada";
  if (demand.documents.note?.status === "rejeitado") return "Reprovada";
  if (demand.documents.note) return "Em conferência";
  return "Pendente";
}

function cteLabel(demand: FreightDemand) {
  if (demand.documents.cte) return "Anexado";
  if (freightStageIndex(demand.stage.id) >= freightStageIndex("NOTA_APROVADA_AG_CTE"))
    return "Pendente";
  return "Aguardando nota";
}

function digitsOnly(value?: string) {
  return (value ?? "").replace(/\D/g, "");
}

function buildWhatsAppUrl(phone?: string, text?: string) {
  const digits = digitsOnly(phone);
  if (!digits) return null;
  const normalized = digits.startsWith("55") ? digits : `55${digits}`;
  const query = text ? `?text=${encodeURIComponent(text)}` : "";
  return `https://wa.me/${normalized}${query}`;
}

function microStatusOf(
  stageId: FreightStageId,
  documents: FreightDocuments,
  vehicleStatus: VehicleStatus,
  vehicleSituation: VehicleSituation,
  finalCommand?: FinalCommand,
): MicroStatus {
  if (finalCommand === "RETORNO_SOLICITADO") {
    return { label: "Retornando", tone: "maintenance" };
  }
  if (finalCommand === "PRONTO_NOVO_FRETE") {
    return { label: "Parado aguardando comando", tone: "muted", urgent: true };
  }

  if (stageId === "DISPONIVEL") {
    if (vehicleStatus === "aguardando-motorista") {
      return { label: "Aguardando motorista", tone: "info" };
    }
    return {
      label:
        vehicleSituation === "disponivel-oficina" ? "Disponível na oficina" : "Disponível no pátio",
      tone: vehicleSituation === "disponivel-oficina" ? "maintenance" : "primary",
    };
  }
  if (stageId === "EM_ROTA_CARREGAR") {
    return { label: "Em rota indo carregar", tone: "warning" };
  }
  if (stageId === "AGUARDANDO_NOTA") {
    return { label: "Parado esperando carga", tone: "warning" };
  }
  if (stageId === "NOTA_EM_CONFERENCIA") {
    if (documents.note?.status === "rejeitado") {
      return { label: "Nota rejeitada", tone: "warning", urgent: true };
    }
    if (documents.note?.resentAfterRejection) {
      return { label: "Nota reenviada", tone: "warning", urgent: true };
    }
    return { label: "Nota em conferência", tone: "warning" };
  }
  if (stageId === "NOTA_APROVADA_AG_CTE") {
    if (documents.note?.status === "rejeitado") {
      return { label: "Nota rejeitada", tone: "warning", urgent: true };
    }
    if (documents.note?.resentAfterRejection) {
      return { label: "Nota reenviada", tone: "warning", urgent: true };
    }
    if (!documents.note) {
      return { label: "Aguardando nota", tone: "warning", urgent: true };
    }
    if (documents.note.status !== "aprovado") {
      return { label: "Nota em conferência", tone: "warning", urgent: true };
    }
    return documents.cte
      ? { label: "Aguardando confirmação", tone: "info" }
      : { label: "Aguardando CTE", tone: "warning", urgent: true };
  }
  if (stageId === "CTE_GERADA_AG_CONFIRMACAO_MOTORISTA") {
    return { label: "Aguardando confirmação", tone: "info" };
  }
  if (stageId === "EM_ROTA_ENTREGA") {
    return { label: "Em rota indo descarregar", tone: "warning" };
  }
  if (stageId === "ENTREGUE_AG_FINALIZACAO") {
    return { label: "Parado esperando descarga", tone: "warning" };
  }
  return {
    label: vehicleStatus === "rota-retornando" ? "Retornando" : "Parado aguardando comando",
    tone: vehicleStatus === "rota-retornando" ? "maintenance" : "muted",
    urgent: vehicleStatus !== "rota-retornando",
  };
}
