import type { Env } from '../index.ts';
import {
  classifyRuntimeEnvironment,
  isEnvironmentConfigError,
  isSecuritySecretError,
  isTestAccountsDisabledError,
} from '../../src/shared/runtimeEnv.ts';
import {
  GuardError,
  assertRoutePolicyConfigured,
  authorizeRoute,
  errorResponse,
} from './_shared/guards.ts';
import { ROUTE_POLICIES, type RoutePolicy } from './_shared/routePolicies.ts';
import { isSchemaNotReadyError } from './_shared/schemaReadiness.ts';
import { ensureV2Schema } from './_shared/v2SchemaBootstrap.ts';
import { iotaModule } from './iota/routes.ts';
import { accountingCoaModule } from './accounting/coa.ts';
import { accountingPostingModule } from './accounting/posting.ts';
import { accountingCloseModule } from './accountingClose/routes.ts';
import { bankReconciliationModule } from './bankReconciliation/routes.ts';
import { budgetsCapitalModule } from './budgets/routes.ts';
import { businessSyncModule } from './businessSync/routes.ts';
import { complianceModule } from './compliance/routes.ts';
import { costAccountingModule } from './costAccounting/routes.ts';
import { crmSalesModule } from './crmSales/routes.ts';
import { crmSalesBootstrapModule } from './crmSales/bootstrap.ts';
import { customerLedgerModule } from './customerLedger/routes.ts';
import { devicesSyncModule } from './devices/routes.ts';
import { etimsComplianceModule } from './etims/routes.ts';
import { fixedAssetsModule } from './fixedAssets/routes.ts';
import { governanceModule } from './governance/routes.ts';
import { healthModule } from './health.ts';
import { productImagesModule } from './productImages/routes.ts';
import { inventoryValuationModule } from './inventory/routes.ts';
import { jobsModule } from './jobs/routes.ts';
import { migrationBackfillModule } from './migration/backfill.ts';
import { orgRbacModule } from './orgRbac/routes.ts';
import { orderCodesModule } from './orderCodes/routes.ts';
import { payrollModule } from './payroll/routes.ts';
import { procurementModule } from './procurement/routes.ts';
import { reportingModule } from './reporting/routes.ts';
import { storageModule } from './storage/routes.ts';
import { supplierLedgerModule } from './supplierLedger/routes.ts';
import { taxModule } from './tax/routes.ts';
import { treasuryFxModule } from './treasuryFx/routes.ts';
import { engineSwitchesModule } from './_shared/operationsCommon.ts';
import { fulfillmentModule } from './fulfillment/routes.ts';
import { manufacturingModule } from './manufacturing/routes.ts';
import { projectsModule } from './projects/routes.ts';
import { warehouseModule } from './warehouse/routes.ts';
import { franchiseModule } from './franchise/routes.ts';
import { vaultContractsModule } from './vault/routes.ts';
import { workflowsModule } from './workflows/routes.ts';
import { itemModelModule } from './itemModel/routes.ts';
import { commerceModule } from './commerce/routes.ts';
import { produceModule } from './produce/routes.ts';
import { foodModule } from './food/routes.ts';
import { salonModule } from './salon/routes.ts';
import { fleetModule } from './fleet/routes.ts';
import { hardwareModule } from './hardware/routes.ts';
import { warrantyModule } from './warranty/routes.ts';
import { apparelFashionModule } from './apparelFashion/routes.ts';
import { homeKitchenFurnitureModule } from './homeKitchenFurniture/routes.ts';
import { schoolBookshopModule } from './schoolBookshop/routes.ts';
import { eventsErpModule } from './eventsErp/routes.ts';
import { equipmentRentalModule } from './equipmentRental/routes.ts';
import { realEstateModule } from './realEstate/routes.ts';
import { ispModule } from './isp/routes.ts';
import { energySolarModule } from './energySolar/routes.ts';
import { agrovetModule } from './agrovet/routes.ts';
import { pharmacyModule } from './pharmacy/routes.ts';
import { analyticsModule } from './analytics/routes.ts';
import { inventoryScienceModule } from './inventoryScience/routes.ts';
import { cashFlowModule } from './cashFlow/routes.ts';
import { riskModule } from './risk/routes.ts';
import { simulationLabModule } from './simulationLab/routes.ts';
import { fraudDetectionModule } from './fraud/routes.ts';
import { pricingAnalyticsModule } from './pricingAnalytics/routes.ts';
import { businessHealthModule } from './businessHealth/routes.ts';
import { modelGovernanceModule } from './modelGovernance/routes.ts';
import { documentIntelligenceModule } from './documentIntelligence/routes.ts';
import { canonicalCatalogModule } from './canonicalCatalog/routes.ts';
import { personalFinanceModule } from './personalFinance/routes.ts';
import { plannerModule } from './planner/routes.ts';
import { priceIntelligenceModule } from './priceIntelligence/routes.ts';
import { partnerAffiliateModule } from './partnerAffiliate/routes.ts';
import { adMarketplaceModule } from './adMarketplace/routes.ts';
import { entitlementsModule } from './entitlements/routes.ts';
import { marketplaceProductReviewsModule } from './marketplaceReviews/routes.ts';
import { businessProfilePageModule } from './businessProfilePage/routes.ts';
import { taxonomyModule } from './taxonomy/routes.ts';

// Architecture rule: pure logic lives in src/shared, I/O lives only in worker modules.

export interface RouteContext {
  request: Request;
  env: Env;
  url: URL;
  params: Record<string, string>;
}

export type ModuleRouteHandler = (
  ctx: RouteContext
) => Response | Promise<Response>;

interface CompiledRoute {
  method: string;
  path: string;
  segments: string[];
  handler: ModuleRouteHandler;
}

interface StaticRoute {
  method: string;
  path: string;
  handler: ModuleRouteHandler;
}

export class ModuleRouter {
  private readonly staticRoutes = new Map<string, StaticRoute>();
  private readonly paramRoutes: CompiledRoute[] = [];
  private readonly policies: Record<string, RoutePolicy>;

  constructor(policies: Record<string, RoutePolicy> = ROUTE_POLICIES) {
    this.policies = policies;
  }

  on(method: string, path: string, handler: ModuleRouteHandler): void {
    const upperMethod = method.toUpperCase();
    if (!path.includes(':')) {
      this.staticRoutes.set(`${upperMethod}:${path}`, {
        method: upperMethod,
        path,
        handler,
      });
      return;
    }
    this.paramRoutes.push({
      method: upperMethod,
      path,
      segments: path.split('/'),
      handler,
    });
  }

  get(path: string, handler: ModuleRouteHandler): void {
    this.on('GET', path, handler);
  }

  post(path: string, handler: ModuleRouteHandler): void {
    this.on('POST', path, handler);
  }

  put(path: string, handler: ModuleRouteHandler): void {
    this.on('PUT', path, handler);
  }

  patch(path: string, handler: ModuleRouteHandler): void {
    this.on('PATCH', path, handler);
  }

  delete(path: string, handler: ModuleRouteHandler): void {
    this.on('DELETE', path, handler);
  }

  listRoutes(): Array<{ method: string; path: string }> {
    const out: Array<{ method: string; path: string }> = [];
    for (const r of this.staticRoutes.values()) {
      out.push({ method: r.method, path: r.path });
    }
    for (const r of this.paramRoutes) {
      out.push({ method: r.method, path: r.path });
    }
    return out;
  }

  async handle(request: Request, env: Env): Promise<Response | null> {
    const url = new URL(request.url);
    const method = request.method.toUpperCase();
    const staticRoute = this.staticRoutes.get(`${method}:${url.pathname}`);

    let matchedHandler: ModuleRouteHandler | null = staticRoute?.handler ?? null;
    let matchedPath: string | null = staticRoute?.path ?? null;
    let params: Record<string, string> = {};

    if (!matchedHandler && this.paramRoutes.length > 0) {
      const reqSegments = url.pathname.split('/');
      for (const route of this.paramRoutes) {
        if (route.method !== method || route.segments.length !== reqSegments.length) {
          continue;
        }
        const candidate: Record<string, string> = {};
        let isMatch = true;
        for (let i = 0; i < route.segments.length; i += 1) {
          const seg = route.segments[i];
          const val = reqSegments[i];
          if (seg.startsWith(':')) {
            candidate[seg.slice(1)] = decodeURIComponent(val);
          } else if (seg !== val) {
            isMatch = false;
            break;
          }
        }
        if (isMatch) {
          matchedHandler = route.handler;
          matchedPath = route.path;
          params = candidate;
          break;
        }
      }
    }

    if (!matchedHandler || !matchedPath) {
      return null;
    }

    try {
      classifyRuntimeEnvironment(env);
      const policy = assertRoutePolicyConfigured(method, matchedPath, this.policies);
      if (env?.DB && policy.kind !== 'public') {
        await ensureV2Schema(env.DB, env);
      }
      await authorizeRoute(
        request,
        env,
        { method, path: matchedPath, url },
        this.policies
      );
      return await matchedHandler({ request, env, url, params });
    } catch (err) {
      if (err instanceof GuardError) {
        return err.toResponse();
      }
      if (isSchemaNotReadyError(err)) {
        return errorResponse(err.status, err.code, err.message);
      }
      if (isSecuritySecretError(err)) {
        return errorResponse(503, err.code, err.message);
      }
      if (isTestAccountsDisabledError(err)) {
        return errorResponse(403, err.code, err.message);
      }
      if (isEnvironmentConfigError(err)) {
        return errorResponse(500, err.code, err.message);
      }
      console.error('[worker/module]', err);
      // A missing table or column means production D1 has not had the latest migrations applied.
      // Say so (503) instead of a generic 500 so the owner can tell a pending migration from a code bug.
      if (/no such (table|column)/i.test(err instanceof Error ? err.message : String(err))) {
        return errorResponse(
          503,
          'SCHEMA_MIGRATION_REQUIRED',
          'This feature is waiting on a database update. Please try again later.'
        );
      }
      return errorResponse(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.');
    }
  }
}

export interface WorkerModule {
  name: string;
  register(router: ModuleRouter, env: Env): void;
}

const registeredModules = new Map<string, WorkerModule>();

export function registerModule(mod: WorkerModule): void {
  registeredModules.set(mod.name, mod);
}

let cachedModuleRouter: ModuleRouter | null = null;

export function createModuleRouter(
  policies: Record<string, RoutePolicy> = ROUTE_POLICIES
): ModuleRouter {
  return new ModuleRouter(policies);
}

export function mountModules(router: ModuleRouter, env: Env): void {
  for (const mod of registeredModules.values()) {
    mod.register(router, env);
  }
}

export function getModuleRouter(env: Env): ModuleRouter {
  if (!cachedModuleRouter) {
    const router = createModuleRouter();
    mountModules(router, env);
    cachedModuleRouter = router;
  }
  return cachedModuleRouter;
}

registerModule(healthModule);
registerModule(productImagesModule);
registerModule(taxonomyModule);
registerModule(migrationBackfillModule);
registerModule(businessSyncModule);
registerModule(devicesSyncModule);
registerModule(orgRbacModule);
registerModule(orderCodesModule);
registerModule(governanceModule);
registerModule(jobsModule);
registerModule(iotaModule);
registerModule(storageModule);
registerModule(accountingPostingModule);
registerModule(accountingCoaModule);
registerModule(accountingCloseModule);
registerModule(customerLedgerModule);
registerModule(supplierLedgerModule);
registerModule(bankReconciliationModule);
registerModule(inventoryValuationModule);
registerModule(warehouseModule);
registerModule(fixedAssetsModule);
registerModule(taxModule);
registerModule(etimsComplianceModule);
registerModule(payrollModule);
registerModule(treasuryFxModule);
registerModule(reportingModule);
registerModule(budgetsCapitalModule);
registerModule(costAccountingModule);
registerModule(crmSalesModule);
registerModule(crmSalesBootstrapModule);
registerModule(procurementModule);
registerModule(engineSwitchesModule);
registerModule(fulfillmentModule);
registerModule(manufacturingModule);
registerModule(projectsModule);
registerModule(franchiseModule);
registerModule(vaultContractsModule);
registerModule(workflowsModule);
registerModule(itemModelModule);
registerModule(commerceModule);
registerModule(produceModule);
registerModule(foodModule);
registerModule(salonModule);
registerModule(fleetModule);
registerModule(hardwareModule);
registerModule(warrantyModule);
registerModule(apparelFashionModule);
registerModule(homeKitchenFurnitureModule);
registerModule(schoolBookshopModule);
registerModule(eventsErpModule);
registerModule(equipmentRentalModule);
registerModule(realEstateModule);
registerModule(ispModule);
registerModule(energySolarModule);
registerModule(agrovetModule);
registerModule(pharmacyModule);
registerModule(complianceModule);
registerModule(analyticsModule);
registerModule(inventoryScienceModule);
registerModule(cashFlowModule);
registerModule(riskModule);
registerModule(simulationLabModule);
registerModule(fraudDetectionModule);
registerModule(pricingAnalyticsModule);
registerModule(businessHealthModule);
registerModule(modelGovernanceModule);
registerModule(documentIntelligenceModule);
registerModule(canonicalCatalogModule);
registerModule(personalFinanceModule);
registerModule(plannerModule);
registerModule(priceIntelligenceModule);
registerModule(partnerAffiliateModule);
registerModule(adMarketplaceModule);
registerModule(entitlementsModule);
registerModule(marketplaceProductReviewsModule);
registerModule(businessProfilePageModule);


