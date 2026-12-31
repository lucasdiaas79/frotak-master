import { useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FileCheck2,
  Loader2,
  Paperclip,
  RefreshCw,
  Send,
  ShieldAlert,
  Smartphone,
  Truck,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  getSmartflowTrip,
  openSmartflowPackageItem,
  openSmartflowReconcileAttachment,
} from "@/modules/smartflow-docs/container";
import {
  CONFIRM_SOURCE_LABEL,
  DELIVERY_CHANNEL_LABEL,
  PACKAGE_ITEM_KIND_LABEL,
  RECONCILE_SOURCE_LABEL,
  RECONCILE_STEP_LABEL,
  currentPackage,
  itemViewedAt,
  packageView,
  previousPackages,
  reconciliationChange,
  releaseView,
  tripActions,
  type DriverPackage,
  type PackageItem,
  type ReleaseIssue,
  type TripSnapshot,
} from "@/modules/smartflow-docs/domain/release";
import {
  PackageDeliveryDialog,
  PackageSendDialog,
  ReconcileDialog,
  ReleaseOverrideDialog,
} from "@/modules/smartflow-docs/ui/ReleaseDialogs";
import { DOC_TONE_CLASS, DOC_TONE_DOT } from "@/modules/smartflow-docs/ui/tone";
import { useSmartflowLive } from "@/modules/smartflow-docs/ui/useSmartflowLive";

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "medium" });

function formatDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : dateTime.format(date);
}

async function openUrl(
  run: () => Promise<{ ok: true; value: string } | { ok: false; message: string }>,
) {
  const result = await run();
  if (!result.ok) {
    toast.error("Não foi possível abrir o arquivo", { description: result.message });
    return;
  }
  window.open(result.value, "_blank", "noopener,noreferrer");
}

type Dialog = "send" | "deliver" | "override" | "reconcile" | null;

/**
 * Liberacao da viagem (demandas 37 a 40): o pacote documental que vai para o motorista, a
 * confirmacao dele, a regra que segura a saida para a Descarga, a excecao autorizada e a
 * conciliacao manual. O banco decide; a tela mostra o motivo exato e as acoes do perfil.
 */
export function SmartflowReleaseSection({
  freightId,
  tenantId,
}: {
  freightId: string;
  tenantId: string;
}) {
  const live = useSmartflowLive<TripSnapshot>(freightId, tenantId, true, getSmartflowTrip);
  const trip = live.data;
  const [dialog, setDialog] = useState<Dialog>(null);
  const [previousOpen, setPreviousOpen] = useState(false);
  const [reconcileOpen, setReconcileOpen] = useState(false);

  const release = trip ? releaseView(trip) : null;
  const pkgView = trip ? packageView(trip) : null;
  const actions = tripActions(trip);
  const current = currentPackage(trip);
  const previous = previousPackages(trip);
  // O motorista ve a versao enviada; enquanto ela nao existe (ou mudou), a tela mostra a previa.
  const shownItems = current && !trip?.outdated ? current.items : (trip?.preview.items ?? []);

  return (
    <div
      id="smartflow-release"
      data-smartflow-release-section
      data-release-state={release?.state ?? "carregando"}
      data-package-state={pkgView?.state ?? "carregando"}
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-2">
            <Truck className="size-4 text-primary" />
            <h3 className="text-[13px] font-bold text-foreground">Liberação da viagem</h3>
          </span>
          {release && (
            <Badge
              data-release-badge={release.state}
              className={cn("px-2 py-0.5 text-[10px]", DOC_TONE_CLASS[release.tone])}
            >
              {release.title}
            </Badge>
          )}
        </div>
        <Button
          variant="ghost"
          size="sm"
          onClick={live.reload}
          aria-label="Atualizar a liberação"
          disabled={live.loading}
        >
          <RefreshCw className={cn("size-3.5", live.loading && "animate-spin")} />
        </Button>
      </div>

      {live.error && !trip && (
        <p className="rounded-2xl border border-destructive/25 bg-destructive/10 p-3 text-[12px] text-destructive">
          Não foi possível carregar a liberação: {live.error}
        </p>
      )}
      {!trip && !live.error && (
        <p className="inline-flex items-center gap-2 text-[12px] text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin" /> Carregando a liberação...
        </p>
      )}

      {trip && release && (
        <div
          data-release-card
          className="space-y-2.5 rounded-2xl border border-border bg-surface-2/45 p-3"
        >
          <div className="flex items-start gap-2.5">
            {release.state === "bloqueada" ? (
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-destructive" />
            ) : release.state === "liberada_excecao" ? (
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
            ) : (
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
            )}
            <div className="min-w-0 space-y-0.5">
              <p className="text-[12.5px] font-bold text-foreground">{release.title}</p>
              <p className="text-[11.5px] leading-relaxed text-muted-foreground">{release.hint}</p>
              {trip.release.releasedAt && (
                <p className="text-[11px] text-muted-foreground" data-release-at>
                  Liberada em {formatDate(trip.release.releasedAt)}
                </p>
              )}
            </div>
          </div>

          {!trip.release.releasedAt && trip.release.blockers.length > 0 && (
            <IssueList
              issues={trip.release.blockers}
              attribute="data-release-blocker"
              tone="danger"
            />
          )}
          {trip.release.warnings.length > 0 && (
            <IssueList
              issues={trip.release.warnings}
              attribute="data-release-warning"
              tone="warning"
            />
          )}

          {trip.release.override && !trip.release.releasedAt && (
            <div
              data-release-override
              className="space-y-1 rounded-2xl border border-warning/30 bg-warning/10 px-3 py-2 text-[11.5px] leading-relaxed text-foreground"
            >
              <p className="font-bold">
                Exceção autorizada
                {trip.release.override.byLabel
                  ? ` por ${trip.release.override.byLabel}`
                  : ""} em {formatDate(trip.release.override.at)}
              </p>
              <p>Motivo: {trip.release.override.reason}</p>
              <p className="text-muted-foreground">
                Vale uma vez, até {formatDate(trip.release.override.expiresAt)}, para as pendências
                daquele momento. Pendência nova continua segurando a viagem.
              </p>
            </div>
          )}

          {actions.override && (
            <Button
              variant="outline"
              size="sm"
              data-release-action="override"
              onClick={() => setDialog("override")}
            >
              <AlertTriangle className="size-3.5" /> Liberar com exceção
            </Button>
          )}
        </div>
      )}

      {trip && pkgView && (
        <div
          data-package-card
          data-package-version={current?.version ?? undefined}
          data-package-channel={current?.channel ?? undefined}
          className="space-y-3 rounded-2xl border border-border bg-surface-2/45 p-3"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0 space-y-0.5">
              <p className="inline-flex items-center gap-2 text-[12.5px] font-bold text-foreground">
                <span className={cn("size-2 rounded-full", DOC_TONE_DOT[pkgView.tone])} />
                {pkgView.title}
              </p>
              <p className="text-[11.5px] leading-relaxed text-muted-foreground">{pkgView.hint}</p>
              {trip.driver && (
                <p
                  data-package-driver={trip.driver.app ? "app" : "expedicao"}
                  className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground"
                >
                  <Smartphone className="size-3" />
                  {trip.driver.name} ·{" "}
                  {trip.driver.app ? "usa o App Motorista" : "sem App Motorista"}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {actions.send && (
                <Button size="sm" data-release-action="send" onClick={() => setDialog("send")}>
                  <Send className="size-3.5" /> {actions.sendLabel}
                </Button>
              )}
              {actions.deliver && (
                <Button
                  variant="outline"
                  size="sm"
                  data-release-action="deliver"
                  onClick={() => setDialog("deliver")}
                >
                  <FileCheck2 className="size-3.5" /> Registrar entrega
                </Button>
              )}
            </div>
          </div>

          {trip.preview.pendencias.length > 0 && (
            <IssueList
              issues={trip.preview.pendencias}
              attribute="data-package-pendencia"
              tone="muted"
            />
          )}

          {current && <PackageMeta pkg={current} />}

          {shownItems.length > 0 && (
            <ul className="space-y-1.5" aria-label="Documentos do pacote">
              {shownItems.map((item) => (
                <PackageItemRow
                  key={item.key}
                  item={item}
                  viewedAt={current && !trip.outdated ? itemViewedAt(current, item) : null}
                />
              ))}
            </ul>
          )}

          {previous.length > 0 && (
            <div className="rounded-2xl border border-border">
              <Button
                variant="ghost"
                size="sm"
                className="h-auto w-full justify-start gap-2 px-3 py-2 text-left"
                aria-expanded={previousOpen}
                data-package-previous-toggle
                onClick={() => setPreviousOpen((value) => !value)}
              >
                <ChevronDown
                  className={cn("size-3.5 shrink-0 transition", previousOpen ? "" : "-rotate-90")}
                />
                <span className="text-[12.5px] font-bold text-foreground">Versões anteriores</span>
                <span className="text-[11px] font-normal text-muted-foreground">
                  {previous.length}
                </span>
              </Button>
              {previousOpen && (
                <ul className="space-y-1.5 border-t border-border p-2">
                  {previous.map((pkg) => (
                    <li
                      key={pkg.id}
                      data-package-previous={pkg.version}
                      className="space-y-0.5 rounded-2xl bg-background/60 px-3 py-2 text-[11.5px] text-muted-foreground"
                    >
                      <p className="font-bold text-foreground">
                        Versão {pkg.version} · substituída em {formatDate(pkg.supersededAt)}
                      </p>
                      <p>
                        Enviada em {formatDate(pkg.sentAt)}
                        {pkg.sentByLabel ? ` por ${pkg.sentByLabel}` : ""} · {pkg.items.length}{" "}
                        {pkg.items.length === 1 ? "documento" : "documentos"}
                      </p>
                      {pkg.confirmedAt && (
                        <p>
                          Confirmada em {formatDate(pkg.confirmedAt)}
                          {pkg.confirmedSource
                            ? ` ${CONFIRM_SOURCE_LABEL[pkg.confirmedSource]}`
                            : ""}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}

      {trip && (actions.reconcile || trip.reconciliations.length > 0) && (
        <div className="rounded-2xl border border-border">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <Button
              variant="ghost"
              size="sm"
              className="h-auto justify-start gap-2 px-0 py-0 text-left hover:bg-transparent"
              aria-expanded={reconcileOpen}
              data-reconciliations-toggle
              onClick={() => setReconcileOpen((value) => !value)}
            >
              <ChevronDown
                className={cn("size-3.5 shrink-0 transition", reconcileOpen ? "" : "-rotate-90")}
              />
              <span className="text-[12.5px] font-bold text-foreground">Conciliação manual</span>
              <span className="text-[11px] font-normal text-muted-foreground">
                {trip.reconciliations.length}{" "}
                {trip.reconciliations.length === 1 ? "registro" : "registros"}
              </span>
            </Button>
            {actions.reconcile && (
              <Button
                variant="outline"
                size="sm"
                data-release-action="reconcile"
                onClick={() => setDialog("reconcile")}
              >
                Conciliar
              </Button>
            )}
          </div>
          {reconcileOpen && (
            <div className="border-t border-border p-2">
              {trip.reconciliations.length === 0 ? (
                <p className="px-1 py-1 text-[11.5px] text-muted-foreground">
                  Nenhuma conciliação neste frete.
                </p>
              ) : (
                <ol className="space-y-1.5">
                  {trip.reconciliations.map((item) => (
                    <li
                      key={item.id}
                      data-reconciliation={item.step}
                      className="space-y-0.5 rounded-2xl bg-surface-2/45 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground"
                    >
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <span className="text-[12px] font-bold text-foreground">
                          {RECONCILE_STEP_LABEL[item.step]}
                        </span>
                        <time className="tabular-nums" dateTime={item.occurredAt}>
                          {formatDate(item.occurredAt)}
                        </time>
                      </div>
                      <p>{reconciliationChange(item)}</p>
                      <p>
                        Fonte: {RECONCILE_SOURCE_LABEL[item.source]} · Motivo: {item.reason}
                      </p>
                      <p className="text-[10.5px] font-semibold text-muted-foreground/80">
                        {item.createdByLabel ?? "FrotaK"} · registrado em{" "}
                        {formatDate(item.createdAt)}
                      </p>
                      {item.attachmentPath && (
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-[11px]"
                          data-reconciliation-file
                          onClick={() =>
                            void openUrl(() =>
                              openSmartflowReconcileAttachment(item.attachmentPath as string),
                            )
                          }
                        >
                          <Paperclip className="size-3" /> {item.attachmentName ?? "Anexo"}
                        </Button>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          )}
        </div>
      )}

      {trip && (
        <>
          <PackageSendDialog
            open={dialog === "send"}
            trip={trip}
            onOpenChange={(open) => setDialog(open ? "send" : null)}
            onDone={live.reload}
          />
          <PackageDeliveryDialog
            open={dialog === "deliver"}
            trip={trip}
            onOpenChange={(open) => setDialog(open ? "deliver" : null)}
            onDone={live.reload}
          />
          <ReleaseOverrideDialog
            open={dialog === "override"}
            trip={trip}
            onOpenChange={(open) => setDialog(open ? "override" : null)}
            onDone={live.reload}
          />
          <ReconcileDialog
            open={dialog === "reconcile"}
            trip={trip}
            tenantId={tenantId}
            onOpenChange={(open) => setDialog(open ? "reconcile" : null)}
            onDone={() => {
              setReconcileOpen(true);
              live.reload();
            }}
          />
        </>
      )}
    </div>
  );
}

function IssueList({
  issues,
  attribute,
  tone,
}: {
  issues: ReleaseIssue[];
  attribute: "data-release-blocker" | "data-release-warning" | "data-package-pendencia";
  tone: "danger" | "warning" | "muted";
}) {
  return (
    <ul className="space-y-1">
      {issues.map((issue) => (
        <li
          key={issue.code}
          {...{ [attribute]: issue.code }}
          className={cn(
            "flex items-start gap-2 rounded-2xl border px-3 py-1.5 text-[11.5px] leading-relaxed",
            DOC_TONE_CLASS[tone],
          )}
        >
          <span className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", DOC_TONE_DOT[tone])} />
          <span className="text-foreground">{issue.message}</span>
        </li>
      ))}
    </ul>
  );
}

function PackageMeta({ pkg }: { pkg: DriverPackage }) {
  return (
    <div
      data-package-meta
      className="space-y-0.5 rounded-2xl border border-border bg-background/60 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground"
    >
      <p>
        <strong className="text-foreground">Versão {pkg.version}</strong> · enviada em{" "}
        {formatDate(pkg.sentAt)}
        {pkg.sentByLabel ? ` por ${pkg.sentByLabel}` : ""} ·{" "}
        {pkg.channel === "app" ? "App Motorista" : "entrega pela expedição"}
      </p>
      {pkg.note && <p data-package-note-text>Observação: {pkg.note}</p>}
      {pkg.viewedAt && (
        <p data-package-viewed-at>Primeira abertura pelo motorista em {formatDate(pkg.viewedAt)}</p>
      )}
      {pkg.confirmedAt ? (
        <p data-package-confirmed-at className="font-semibold text-success">
          Recebimento confirmado em {formatDate(pkg.confirmedAt)}
          {pkg.confirmedSource ? ` ${CONFIRM_SOURCE_LABEL[pkg.confirmedSource]}` : ""}
          {pkg.confirmedByLabel ? ` (${pkg.confirmedByLabel})` : ""}
        </p>
      ) : (
        <p>Recebimento ainda não confirmado.</p>
      )}
      {pkg.confirmChannel && (
        <p>
          Canal: {DELIVERY_CHANNEL_LABEL[pkg.confirmChannel]}
          {pkg.confirmReason ? ` · ${pkg.confirmReason}` : ""}
        </p>
      )}
    </div>
  );
}

function PackageItemRow({ item, viewedAt }: { item: PackageItem; viewedAt: string | null }) {
  const [opening, setOpening] = useState(false);
  const canOpen = !!item.storageBucket && !!item.storagePath;
  return (
    <li
      data-package-item={item.kind}
      data-package-item-key={item.key}
      data-package-viewed={viewedAt ? "true" : "false"}
      className="flex flex-col gap-2 rounded-2xl border border-border bg-background/60 px-3 py-2 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="min-w-0 space-y-0.5">
        <p className="flex flex-wrap items-center gap-1.5 text-[12px] font-bold text-foreground">
          <Badge className={cn("px-1.5 py-0 text-[9px]", DOC_TONE_CLASS.muted)}>
            {PACKAGE_ITEM_KIND_LABEL[item.kind]}
          </Badge>
          <span className="min-w-0 truncate" title={item.label}>
            {item.label}
          </span>
        </p>
        {item.detail && (
          <p className="break-words text-[11px] text-muted-foreground">{item.detail}</p>
        )}
        {item.notice && (
          <p
            data-package-notice
            className="rounded-xl border border-warning/30 bg-warning/10 px-2 py-1 text-[11px] text-foreground"
          >
            Aviso da ANTT: {item.notice}
          </p>
        )}
        {viewedAt && (
          <p className="text-[10.5px] font-semibold text-success">
            Aberto pelo motorista em {formatDate(viewedAt)}
          </p>
        )}
      </div>
      {canOpen && (
        <Button
          variant="ghost"
          size="sm"
          className="self-start sm:self-auto"
          data-package-open={item.key}
          disabled={opening}
          onClick={async () => {
            setOpening(true);
            await openUrl(() => openSmartflowPackageItem(item));
            setOpening(false);
          }}
        >
          {opening ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <ExternalLink className="size-3.5" />
          )}
          Abrir
        </Button>
      )}
    </li>
  );
}
