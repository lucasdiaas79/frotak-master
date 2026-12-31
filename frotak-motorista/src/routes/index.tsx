import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { AnimatePresence, motion } from "motion/react";
import { Gauge, Home, Route as RouteIcon, FileText, User, Sparkles } from "lucide-react";
import { Toaster, toast } from "sonner";
import { HomeScreen } from "@/components/app/HomeScreen";
import { TripScreen } from "@/components/app/TripScreen";
import { DocsScreen } from "@/components/app/DocsScreen";
import { ProfileScreen } from "@/components/app/ProfileScreen";
import { LoginScreen } from "@/components/app/LoginScreen";
import { PasswordSetupScreen } from "@/components/app/PasswordSetupScreen";
import { Sheet } from "@/components/app/Sheet";
import { FuelSheet } from "@/components/app/FuelSheet";
import { ExpenseSheet } from "@/components/app/ExpenseSheet";

import { cn } from "@/lib/utils";
import { OpsApp } from "@/demo/ui/OpsApp";
import { fetchOpsContext } from "@/demo/live";
import { readCachedLive } from "@/demo/store";
import { useSmartflowPackage } from "@/hooks/use-smartflow-package";
import { confirmSmartflowPackage, smartflowDriverMessage } from "@/lib/smartflowPackage";
import { useTheme } from "@/lib/theme";
import {
  advanceDriverStage,
  completeDriverReturn,
  completeDriverPasswordSetup,
  DriverAccessBlocked,
  FALLBACK_STAGE,
  FALLBACK_TRIP,
  financeFromContext,
  getInitialSession,
  listDriverCashEntryStations,
  loadDriverContext,
  registerDriverCashEntry,
  registerDriverDocument,
  registerDriverExpense,
  registerDriverFuel,
  registerDriverStationCashEntry,
  signInDriver,
  signOutDriver,
  stageFromContext,
  submitDriverDailyAllowance,
  subscribeDriverAuthChanges,
  subscribeDriverOperationalChanges,
  tripFromContext,
  type DriverAppContext,
  type DriverAppStageId,
  type DriverCashEntryStation,
  type VehicleFreightStage,
} from "@/lib/driverApi";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "FrotaK Motorista - Sua viagem, do jeito simples" },
      {
        name: "description",
        content:
          "Aplicativo oficial do motorista FrotaK: acompanhe a viagem, confirme etapas, envie documentos e fale com a central em poucos toques.",
      },
      { property: "og:title", content: "FrotaK Motorista" },
      {
        property: "og:description",
        content:
          "Operacao em campo em uma experiencia continua: mapa ao vivo, etapas guiadas e documentos na palma da mao.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: App,
});

type Tab = "home" | "trip" | "docs" | "profile";
type PendingOdometerAdvance = { kind: "start" | "end"; unloadedTons?: number } | null;

const TABS: { id: Tab; label: string; icon: typeof Home }[] = [
  { id: "home", label: "Inicio", icon: Home },
  { id: "trip", label: "Viagem", icon: RouteIcon },
  { id: "docs", label: "Docs", icon: FileText },
  { id: "profile", label: "Perfil", icon: User },
];

const SUGGESTIONS = [
  "Qual a proxima etapa da minha viagem?",
  "Onde abastecer mais barato na BR-101?",
  "Avisar a central sobre atraso",
  "Como anexar a nota fiscal?",
];

const NEXT_STAGE_BY_APP_STAGE: Partial<Record<DriverAppStageId, VehicleFreightStage>> = {
  demanda: "EM_ROTA_CARREGAR",
  remetente: "AGUARDANDO_NOTA",
  carregamento: "NOTA_EM_CONFERENCIA",
  documentos: "EM_ROTA_ENTREGA",
  destinatario: "ENTREGUE_AG_FINALIZACAO",
  descarga: "ENTREGA_FINALIZADA",
};

function App() {
  const { theme } = useTheme();
  const [authenticated, setAuthenticated] = useState(false);
  const [booting, setBooting] = useState(true);
  const [tab, setTab] = useState<Tab>("home");
  const [fuelOpen, setFuelOpen] = useState(false);
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [cashEntryStations, setCashEntryStations] = useState<DriverCashEntryStation[]>([]);
  const [cashEntryStationsLoading, setCashEntryStationsLoading] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [pendingOdometerAdvance, setPendingOdometerAdvance] =
    useState<PendingOdometerAdvance>(null);
  const [context, setContext] = useState<DriverAppContext | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const contextRequestId = useRef(0);
  const stage = useMemo(() => stageFromContext(context), [context]);
  const trip = useMemo(() => tripFromContext(context), [context]);
  const finance = useMemo(() => financeFromContext(context), [context]);
  const longTripMode = context?.config.driverAppMode === "long_trip_multi_freight";
  const smartflow = useSmartflowPackage(
    authenticated && stage.id === "documentos",
    context?.vehicle?.current_freight_id ?? null,
  );

  useEffect(() => {
    if (!expenseOpen || context?.config.expenseScope !== "trip") return;

    let active = true;
    setCashEntryStationsLoading(true);
    void listDriverCashEntryStations()
      .then((stations) => {
        if (active) setCashEntryStations(stations);
      })
      .catch((error) => {
        if (!active) return;
        setCashEntryStations([]);
        toast.error(error instanceof Error ? error.message : "Nao foi possivel carregar os postos");
      })
      .finally(() => {
        if (active) setCashEntryStationsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [expenseOpen, context?.config.expenseScope]);

  const applyAuthoritativeContext = useCallback((next: DriverAppContext) => {
    contextRequestId.current += 1;
    setContext(next);
    setLoadError(null);
    return next;
  }, []);

  const refreshContext = useCallback(async () => {
    const requestId = contextRequestId.current + 1;
    contextRequestId.current = requestId;
    const next = await loadDriverContext();
    if (contextRequestId.current === requestId) {
      setContext(next);
      setLoadError(null);
    }
    return next;
  }, []);

  useEffect(() => {
    let active = true;
    void getInitialSession()
      .then(async (session) => {
        if (!active) return;
        if (!session) {
          setAuthenticated(false);
          setBooting(false);
          return;
        }
        setAuthenticated(true);
        await refreshContext();
      })
      .catch((error) => {
        if (error instanceof DriverAccessBlocked) {
          // A sessao ja saiu (loadDriverContext): volta para o login com o motivo.
          setAuthenticated(false);
          toast.error(error.message, { duration: 12_000 });
          return;
        }
        setLoadError(error instanceof Error ? error.message : "Nao foi possivel carregar dados");
      })
      .finally(() => {
        if (active) setBooting(false);
      });

    return () => {
      active = false;
    };
  }, [refreshContext]);

  useEffect(
    () =>
      subscribeDriverAuthChanges(() => {
        contextRequestId.current += 1;
        setAuthenticated(false);
        setContext(null);
        setTab("home");
      }),
    [],
  );

  useEffect(() => {
    const driverId = context?.driver.id;
    const tenantId = context?.driver.tenant_id;
    if (!authenticated || !driverId || !tenantId) return;

    let disposed = false;
    let refreshing = false;
    let refreshQueued = false;
    const refreshSafely = () => {
      if (disposed) return;
      if (refreshing) {
        refreshQueued = true;
        return;
      }
      refreshing = true;
      void refreshContext()
        .catch((error) => {
          setLoadError(error instanceof Error ? error.message : "Nao foi possivel atualizar dados");
        })
        .finally(() => {
          refreshing = false;
          if (refreshQueued && !disposed) {
            refreshQueued = false;
            queueMicrotask(refreshSafely);
          }
        });
    };

    let subscribedOnce = false;
    const unsubscribe = subscribeDriverOperationalChanges(
      {
        tenantId,
        driverId,
        vehicleId: context.vehicle?.id,
        freightId: context.vehicle?.current_freight_id,
        tripCycleId: context.tripCycle?.id,
      },
      refreshSafely,
      (status) => {
        if (status === "SUBSCRIBED") {
          if (subscribedOnce) refreshSafely();
          subscribedOnce = true;
          return;
        }
        if (document.visibilityState !== "hidden") refreshSafely();
      },
    );

    const interval = window.setInterval(refreshSafely, 10000);
    window.addEventListener("focus", refreshSafely);
    const refreshWhenVisible = () => {
      if (document.visibilityState !== "hidden") refreshSafely();
    };
    document.addEventListener("visibilitychange", refreshWhenVisible);

    return () => {
      disposed = true;
      unsubscribe();
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshSafely);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [
    authenticated,
    context?.driver.id,
    context?.driver.tenant_id,
    context?.tripCycle?.id,
    context?.vehicle?.current_freight_id,
    context?.vehicle?.id,
    refreshContext,
  ]);

  const advance = async (unloadedTons?: number, odometer?: number) => {
    if (!trip.vehicleId || !stage.canDriverAdvance) {
      toast.error("Esta etapa depende da central");
      return;
    }

    if (longTripMode && stage.id === "demanda" && !context?.tripCycle?.startOdometer && !odometer) {
      setPendingOdometerAdvance({ kind: "start", unloadedTons });
      return;
    }

    if (longTripMode && stage.id === "retorno" && !odometer) {
      setPendingOdometerAdvance({ kind: "end", unloadedTons });
      return;
    }

    // SmartFlow ligado (Onda 7): "Confirmar recebimento" grava a confirmacao do pacote e depois
    // pede a saida; o banco so libera a viagem com tudo em dia.
    const smartflowDocs = stage.id === "documentos" && smartflow.state.enabled;
    try {
      if (smartflowDocs) {
        const pkg = smartflow.state.package;
        if (!pkg) {
          toast.error("Aguarde a expedição enviar os documentos da viagem.");
          return;
        }
        if (!pkg.confirmedAt) await confirmSmartflowPackage(pkg.id);
      }
      const next =
        stage.id === "retorno"
          ? await completeDriverReturn(trip.vehicleId, odometer)
          : await advanceDriverStage(
              trip.vehicleId,
              unloadedTons,
              odometer,
              NEXT_STAGE_BY_APP_STAGE[stage.id],
            );
      applyAuthoritativeContext(next);
      if (stage.id === "retorno") setTab("home");
      toast.success(`${stage.title} confirmado`);
    } catch (error) {
      if (smartflowDocs) {
        toast.error(smartflowDriverMessage(error), { duration: 12_000 });
        void smartflow.refresh().catch(() => undefined);
        return;
      }
      toast.error(error instanceof Error ? error.message : "Nao foi possivel avancar");
    }
  };

  // Tenant com os modulos da operacao (jornada, rotas, combustivel...): abre o app novo.
  // undefined = ainda nao conferiu; null = segue no app antigo.
  const [opsCtx, setOpsCtx] = useState<unknown>(undefined);
  useEffect(() => {
    if (!authenticated || opsCtx !== undefined) return;
    if (context?.profile?.must_change_password) return;
    if (!context && !loadError) return;
    let alive = true;
    fetchOpsContext()
      .then((ctx) => alive && setOpsCtx(ctx))
      .catch(() => alive && setOpsCtx(readCachedLive()?.live ? "cached" : null));
    return () => {
      alive = false;
    };
  }, [authenticated, context, loadError, opsCtx]);

  if (authenticated && opsCtx) {
    return <OpsApp ctx={opsCtx} />;
  }

  if (booting) {
    return (
      <main className="mx-auto grid h-dvh max-w-[520px] place-items-center overflow-hidden bg-background px-6 text-center">
        <div>
          <div className="font-display text-[34px] leading-none font-extrabold tracking-tight">
            frota<span className="text-primary">k</span>
          </div>
          <p className="mt-4 text-[14px] font-semibold text-muted-foreground">Carregando app...</p>
        </div>
        <Toaster position="top-center" theme={theme} richColors />
      </main>
    );
  }

  if (!authenticated) {
    return (
      <main className="mx-auto flex h-dvh max-w-[520px] flex-col overflow-hidden bg-background">
        <LoginScreen
          onLogin={async (phone, password) => {
            await signInDriver(phone, password);
            await refreshContext();
            setAuthenticated(true);
            setTab("home");
          }}
        />
        <Toaster position="top-center" theme={theme} richColors />
      </main>
    );
  }

  if (context?.profile?.must_change_password) {
    return (
      <main className="mx-auto flex h-dvh max-w-[520px] flex-col overflow-hidden bg-background">
        <PasswordSetupScreen
          driverName={context.driver.name}
          onComplete={async (password) => {
            const next = await completeDriverPasswordSetup(password);
            applyAuthoritativeContext(next);
            setTab("home");
          }}
        />
        <Toaster position="top-center" theme={theme} richColors />
      </main>
    );
  }

  return (
    <main className="mx-auto flex h-dvh max-w-[520px] flex-col overflow-hidden bg-background">
      <div className="relative flex-1 overflow-hidden">
        <AnimatePresence mode="wait">
          <motion.div
            key={tab}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="absolute inset-0"
          >
            {tab === "home" && (
              <HomeScreen
                driverName={context?.driver.name ?? "-"}
                stage={stage}
                trip={trip}
                finance={finance}
                financeScope={context?.config.expenseScope ?? "freight"}
                tripCycleFreightCount={context?.tripCycle?.freightCount}
                onOpenTrip={() => setTab("trip")}
                onAssistant={() => setAiOpen(true)}
                onFuel={() => setExpenseOpen(true)}
              />
            )}
            {tab === "trip" && (
              <TripScreen
                stage={stage}
                trip={trip}
                documents={context?.documents ?? []}
                smartflow={smartflow.state}
                onSmartflowViewed={() => void smartflow.refresh().catch(() => undefined)}
                onAdvance={(unloadedTons) => void advance(unloadedTons)}
                onDocument={async (kind, fileName, file) => {
                  const next = await registerDriverDocument({ kind, fileName, file });
                  applyAuthoritativeContext(next);
                }}
                onFuel={() => setExpenseOpen(true)}
              />
            )}
            {tab === "docs" && (
              <DocsScreen
                trip={trip}
                documents={context?.documents ?? []}
                onDocument={async (kind, fileName) => {
                  const next = await registerDriverDocument({ kind, fileName });
                  applyAuthoritativeContext(next);
                }}
              />
            )}
            {tab === "profile" && (
              <ProfileScreen
                trip={trip}
                onLogout={async () => {
                  await signOutDriver();
                  setAuthenticated(false);
                  setContext(null);
                  setTab("home");
                  toast("Voce saiu do aplicativo");
                }}
              />
            )}
          </motion.div>
        </AnimatePresence>

        <FuelSheet
          open={fuelOpen}
          onClose={() => setFuelOpen(false)}
          onSave={async (input) => {
            const next = await registerDriverFuel({
              ...input,
              tenantId: context?.driver.tenant_id,
            });
            applyAuthoritativeContext(next);
          }}
        />

        <ExpenseSheet
          open={expenseOpen}
          onClose={() => setExpenseOpen(false)}
          financeScope={context?.config.expenseScope ?? "freight"}
          stations={cashEntryStations}
          stationsLoading={cashEntryStationsLoading}
          longTripMode={context?.config.driverAppMode === "long_trip_multi_freight"}
          dailyAllowance={context?.dailyAllowance}
          onFuel={() => {
            setExpenseOpen(false);
            setFuelOpen(true);
          }}
          onSave={async (input) => {
            const next = await registerDriverExpense(input);
            applyAuthoritativeContext(next);
          }}
          onSaveEntry={async (input) => {
            const next = input.stationPartnerId
              ? await registerDriverStationCashEntry({
                  stationPartnerId: input.stationPartnerId,
                  amount: input.amount,
                  notes: input.notes,
                })
              : await registerDriverCashEntry({
                  origin: input.origin ?? "Entrada",
                  amount: input.amount,
                  notes: input.notes,
                });
            applyAuthoritativeContext(next);
          }}
          onSaveDailyAllowance={async (input) => {
            const dailyAllowance = await submitDriverDailyAllowance(input);
            contextRequestId.current += 1;
            setContext((current) => (current ? { ...current, dailyAllowance } : current));
          }}
        />

        <OdometerSheet
          open={Boolean(pendingOdometerAdvance)}
          kind={pendingOdometerAdvance?.kind ?? "start"}
          startOdometer={context?.tripCycle?.startOdometer}
          onClose={() => setPendingOdometerAdvance(null)}
          onConfirm={(odometer) => {
            const pending = pendingOdometerAdvance;
            setPendingOdometerAdvance(null);
            void advance(pending?.unloadedTons, odometer);
          }}
        />

        <Sheet open={aiOpen} onClose={() => setAiOpen(false)} title="Assistente FrotaK">
          <div className="flex items-start gap-3 rounded-2xl border border-primary/25 bg-primary/8 p-4">
            <Sparkles className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <p className="text-[14px] leading-relaxed">
              Voce esta na etapa <strong>{stage.title}</strong>. {stage.subtitle} Proximo passo:{" "}
              <strong>{stage.action.toLowerCase()}</strong>.
            </p>
          </div>
          {loadError && (
            <button
              onClick={() => void refreshContext()}
              className="mt-3 w-full rounded-2xl border border-border bg-surface-2/40 p-4 text-left text-[13px] font-semibold text-muted-foreground"
            >
              Nao foi possivel atualizar os dados. Toque para tentar novamente.
            </button>
          )}
          <div className="mt-4 space-y-2">
            {SUGGESTIONS.map((s) => (
              <motion.button
                key={s}
                whileTap={{ scale: 0.98 }}
                onClick={() => toast("Assistente respondendo...")}
                className="w-full rounded-2xl border border-border bg-surface-2/40 p-4 text-left text-[14px] font-semibold"
              >
                {s}
              </motion.button>
            ))}
          </div>
        </Sheet>
      </div>

      <nav className="relative z-30 grid shrink-0 grid-cols-4 border-t border-border bg-background/85 px-2 pt-1.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))] backdrop-blur-xl">
        {TABS.map(({ id, label, icon: Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              onClick={() => setTab(id)}
              className="relative flex flex-col items-center gap-1 py-1.5"
            >
              {active && (
                <motion.span
                  layoutId="tabpill"
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                  className="absolute inset-x-4 inset-y-0 rounded-2xl bg-primary/10"
                />
              )}
              <Icon
                className={cn(
                  "relative h-5.5 w-5.5 transition-colors",
                  active ? "text-primary" : "text-muted-foreground",
                )}
              />
              <span
                className={cn(
                  "relative text-[10px] font-bold tracking-wide",
                  active ? "text-primary" : "text-muted-foreground",
                )}
              >
                {label}
              </span>
            </button>
          );
        })}
      </nav>

      <Toaster position="top-center" theme={theme} richColors />
    </main>
  );
}

function parseDecimal(value: string) {
  const normalized = value
    .trim()
    .replace(/\.(?=\d{3}(,|$))/g, "")
    .replace(",", ".");
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

function toNumber(value?: number | string | null) {
  if (value == null) return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function OdometerSheet({
  open,
  kind,
  startOdometer,
  onClose,
  onConfirm,
}: {
  open: boolean;
  kind: "start" | "end";
  startOdometer?: number | string | null;
  onClose: () => void;
  onConfirm: (odometer: number) => void;
}) {
  const [value, setValue] = useState("");
  const start = toNumber(startOdometer);
  const title = kind === "start" ? "Odometro inicial" : "Odometro final";
  const description =
    kind === "start"
      ? "Informe o KM atual antes de iniciar o tiro longo."
      : "Informe o KM atual ao chegar no patio.";

  useEffect(() => {
    if (open) setValue("");
  }, [open]);

  const submit = () => {
    const odometer = parseDecimal(value);
    if (!odometer || odometer <= 0) {
      toast.error("Informe um odometro valido.");
      return;
    }
    if (kind === "end" && start != null && odometer < start) {
      toast.error("Odometro final nao pode ser menor que o inicial.");
      return;
    }
    onConfirm(odometer);
  };

  return (
    <Sheet open={open} onClose={onClose} title={title}>
      <div className="rounded-3xl border border-primary/20 bg-primary/8 p-4">
        <span className="grid h-11 w-11 place-items-center rounded-2xl bg-background text-primary">
          <Gauge className="h-5 w-5" />
        </span>
        <p className="mt-3 text-[15px] font-extrabold">{description}</p>
        {kind === "end" && start != null ? (
          <p className="mt-1 text-[12px] font-semibold text-muted-foreground">
            Odometro inicial registrado: {start.toLocaleString("pt-BR")} km
          </p>
        ) : null}
      </div>

      <label className="mt-4 block rounded-2xl border border-border bg-surface-2/40 px-4 py-3">
        <span className="label-xs">Km atual</span>
        <input
          autoFocus
          inputMode="decimal"
          value={value}
          onChange={(event) => setValue(event.target.value)}
          placeholder="Ex.: 152000"
          className="mt-1 w-full bg-transparent text-[18px] font-bold outline-none placeholder:text-muted-foreground/60"
        />
      </label>

      <div className="mt-4 grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={onClose}
          className="rounded-2xl border border-border px-4 py-3 text-[14px] font-bold"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={submit}
          className="rounded-2xl bg-primary px-4 py-3 text-[14px] font-bold text-primary-foreground"
        >
          Confirmar
        </button>
      </div>
    </Sheet>
  );
}
