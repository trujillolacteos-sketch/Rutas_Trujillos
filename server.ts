import express from 'express';
import compression from 'compression';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { createServer as createViteServer } from 'vite';
import { generateMasterPlan } from './server/algorithm';
import { optimizeRouteOrderWithRoads } from './server/roadRoutingService.ts';
import { executeKw, reconcileSinglePosSession } from './server/odoo';
import { requireAuth, AuthRequest } from './src/middleware/auth.ts';
import { startOdooSync, syncCommissions, loadLocalCommissions, saveLocalCommissions } from './server/odooSync.ts';
import { getSalesReport } from './server/reportsService';
import { db, pool } from './src/db/index.ts';
import { gpsLogs, commissions, payrolls } from './src/db/schema.ts';
import { getUserRole } from './src/db/users.ts';
import { eq, desc } from 'drizzle-orm';
import cron from 'node-cron';

const STORE_FILE = 'data_store.json';
let _cachedState: AppState | null = null;
let _isStartupInitialized = false;
let _weeklySyncPromise: Promise<any> | null = null;

import { AppState } from './src/types.ts';
import { adminDb } from './src/lib/firebase-admin.ts';
import {
  encryptPayload,
  decryptPayload,
  saveLocalEncryptedBackup,
  saveLocalEncryptedBackupAsync
} from './server/cryptoBackup.ts';
import { uploadEncryptedBackupToDrive, startDriveBackupCron } from './server/googleDriveBackup.ts';
import {
  getProductionConfig,
  getAvailableProductionLots,
  createProductionBatch,
  createPackagingBatch,
  getOdooLiveInventory,
  loadLocalProduction,
  saveLocalProduction,
  loadLocalPackaging,
  saveLocalPackaging,
  updateProductionCosts,
  loadLocalPurchases,
  saveLocalPurchases,
  recordPurchase,
  getIngredientLotsCatalog,
  fetchOdooDairyCatalog,
  configureProductSku,
  getSuppliesInventory,
  updateSupplyStockConfig,
  getProductionKPIs,
  syncLineReportToProductionLot,
  removeLineReportBatch
} from './server/productionService.ts';
import {
  getGoogleSheetUsers,
  saveUsersToGoogleSheet,
  initUsersSyncOnStartup
} from './server/usersSheetService.ts';
import {
  appendTrackingLogsToSheet,
  loadTrackingLogsFromSheet
} from './server/trackingSheetService.ts';
import {
  saveClientOverridesToGoogleSheet,
  loadClientOverridesFromGoogleSheet
} from './server/clientOverridesSheetService.ts';
import {
  loadLocalLineReports,
  createLineReport,
  deleteLineReport
} from './server/productionLinesService.ts';
import {
  getRecipesPayload,
  saveRecipesConfigAndSync,
  forceSyncRecipesToSheet,
  initRecipesOnStartup,
  calculateRecipeById,
  validateCaptureById
} from './server/recipeService.ts';
import { getUnifiedProductionKPIs } from './server/productionHistoryService.ts';
import {
  initPipelineOnStartup,
  getPipelineState,
  getTraceabilityChain,
  createPipelineRecepcionLeche,
  createPipelineDescremado,
  createPipelineBase,
  createPipelineEspecializacion,
  updatePipelineDesuerado,
  updatePipelineYogurtControl,
  updatePipelineCalientesControl,
  updatePipelineFundidosControl,
  createPipelineEmpaque,
  retryPipelineOdooSync,
  deletePipelineLot
} from './server/productionPipelineService.ts';
import {
  listCostingRecords,
  loadCostingAuditLog,
  applyCostingCorrection,
  syncCostsAndLotsFromGoogleSheets,
  rescueAndRecalculateLot
} from './server/productionCostingCorrectionService.ts';

import {
  calculateProductionForecast,
  invalidateForecastCache
} from './server/productionForecastService.ts';
import {
  syncProductsToGoogleSheet,
  syncSingleProductFromOdoo
} from './server/productsSheetService.ts';
import {
  syncClientsToGoogleSheet,
  syncSingleClientFromOdoo,
  getMasterClientsCatalog
} from './server/clientsSheetService.ts';
import {
  loadLocalClientAnalysis,
  refreshClientAnalysis200d,
  getNextSundayNoonMx
} from './server/clientAnalysisService.ts';
import {
  generateClientAnalysisPdfBuffer
} from './server/clientAnalysisPdfService.ts';
import {
  syncRoutePlanToGoogleSheet
} from './server/routePlansSheetService.ts';
import {
  saveZonesToGoogleSheet,
  loadZonesFromGoogleSheet
} from './server/zonesSheetService.ts';
import {
  saveRouteAssignmentsToGoogleSheet,
  loadRouteAssignmentsFromGoogleSheet,
  normalizeActiveDaysList,
  ALL_ROUTE_DAYS
} from './server/routeAssignmentsSheetService.ts';
import {
  executeOdooTagsFidelizacion,
  getOdooTagsFidelizacionPreview
} from './server/odooFidelizacionService';

import {
  initContabilidadOnStartup,
  createMovimiento,
  createDepositoBancario,
  deleteLocalMovimiento,
  calculateContabilidadBalances,
  calculateEstadoResultados,
  loadLocalContabilidad,
  fetchGoogleSheetContabilidad,
  getCajaChicaBalance
} from './server/contabilidadService.ts';
import { getOdooVsContabilidadReport } from './server/odooVsContabilidadService.ts';

import {
  initRHOnStartup,
  loadLocalRH,
  syncRHFromSheets,
  getRHStats,
  getNextNumeroEmpleado,
  createEmpleado,
  updateEmpleado,
  darDeBajaEmpleado,
  reactivarEmpleado
} from './server/rhService.ts';

import {
  initChecadasOnStartup,
  loadLocalChecadas,
  loadStore,
  syncChecadasFromSheets,
  updateChecadaDay,
  updateIncapacidadesVacaciones,
  archivarSemanaActual,
  getChecadasStats
} from './server/checadasService.ts';

import {
  loadNominaStore,
  saveNominaStore,
  sincronizarNominaSemanal,
  updateEmpleadoAjustes,
  markWhatsAppEnviado,
  archivarSemanaNomina,
  getNominaRutas,
  updateNominaRuta
} from './server/nominaService.ts';
import {
  listFormatosFilesForRole,
  downloadFormatoFile,
  invalidateFormatosCache
} from './server/formatosDriveService.ts';
import {
  suggestRoutesForClient,
  insertVisitOptimallyInState,
  refreshRouteGeometryBestEffort,
  appendUnregisteredClientReportToSheet,
  VALID_DAYS
} from './server/customerServiceService.ts';
import {
  loadLocalOdooCatalog,
  syncOdooMasterCatalog,
  updateCatalogBridgeMapping
} from './server/odooCatalogSyncService.ts';
import {
  loadLocalQuotations,
  loadSyncMeta,
  createPurchaseQuotation,
  approveQuotationToPurchase,
  cancelPurchaseQuotation,
  pushAppPurchasesToOdoo,
  syncPurchasesAndQuotationsFromOdoo,
  completePurchaseLotReception
} from './server/odooPurchasesSyncService.ts';

const PAYROLLS_FILE = 'payrolls_store.json';

export function loadLocalPayrolls(): any[] {
  if (fs.existsSync(PAYROLLS_FILE)) {
    try {
      return JSON.parse(fs.readFileSync(PAYROLLS_FILE, 'utf8'));
    } catch (e) {
      console.error('Error reading payrolls_store.json:', e);
    }
  }
  return [];
}

export function saveLocalPayrolls(records: any[]) {
  try {
    fs.writeFileSync(PAYROLLS_FILE, JSON.stringify(records, null, 2));
  } catch (e) {
    console.error('Error saving payrolls_store.json:', e);
  }
}

async function initPersistentDatabase() {
  if (process.env.DATABASE_URL) {
    try {
      const client = await pool.connect();
      try {
        // Auto-create all required tables if they don't exist
        await client.query(`
          CREATE TABLE IF NOT EXISTS app_state (
            key TEXT PRIMARY KEY,
            data TEXT NOT NULL,
            updated_at TIMESTAMP DEFAULT NOW()
          );

          CREATE TABLE IF NOT EXISTS users (
            id SERIAL PRIMARY KEY,
            uid TEXT NOT NULL UNIQUE,
            email TEXT NOT NULL,
            role VARCHAR(50) DEFAULT 'user',
            created_at TIMESTAMP DEFAULT NOW()
          );

          CREATE TABLE IF NOT EXISTS gps_logs (
            id SERIAL PRIMARY KEY,
            route_id INTEGER NOT NULL,
            lat DOUBLE PRECISION NOT NULL,
            lng DOUBLE PRECISION NOT NULL,
            timestamp TIMESTAMP NOT NULL,
            created_at TIMESTAMP DEFAULT NOW()
          );

          CREATE TABLE IF NOT EXISTS payrolls (
            id SERIAL PRIMARY KEY,
            route_id INTEGER NOT NULL,
            route_name TEXT NOT NULL,
            start_date TIMESTAMP NOT NULL,
            end_date TIMESTAMP NOT NULL,
            base_salary DOUBLE PRECISION NOT NULL DEFAULT 0,
            total_commissions DOUBLE PRECISION NOT NULL DEFAULT 0,
            created_at TIMESTAMP DEFAULT NOW()
          );

          CREATE TABLE IF NOT EXISTS commissions (
            id SERIAL PRIMARY KEY,
            order_id INTEGER NOT NULL UNIQUE,
            order_name TEXT NOT NULL,
            route_id INTEGER NOT NULL,
            client_id INTEGER,
            client_name TEXT,
            client_type VARCHAR(50),
            order_total DOUBLE PRECISION NOT NULL,
            commission_amount DOUBLE PRECISION NOT NULL,
            commission_rate DOUBLE PRECISION NOT NULL,
            is_paid BOOLEAN NOT NULL DEFAULT FALSE,
            is_liquidated BOOLEAN NOT NULL DEFAULT TRUE,
            date_order TIMESTAMP NOT NULL,
            created_at TIMESTAMP DEFAULT NOW()
          );
        `);

        const res = await client.query(`SELECT data FROM app_state WHERE key = 'master_state' LIMIT 1;`);
        if (res.rows && res.rows.length > 0 && res.rows[0].data) {
          try {
            const dbState = JSON.parse(res.rows[0].data);
            if (dbState && typeof dbState === 'object') {
              if (!dbState.settings) dbState.settings = {};
              if (typeof dbState.settings.commissionRatePerson !== 'number') dbState.settings.commissionRatePerson = 1.5;
              if (typeof dbState.settings.commissionRateCompany !== 'number') dbState.settings.commissionRateCompany = 1.0;
              if (typeof dbState.settings.commissionAdjustmentMultiplier !== 'number') dbState.settings.commissionAdjustmentMultiplier = 1.0;
              _cachedState = dbState;
              fs.writeFileSync(STORE_FILE, JSON.stringify(dbState, null, 2));
              console.log("Master state restored from PostgreSQL database.");
            }
          } catch (parseErr) {
            console.error("Error parsing master state from database:", parseErr);
          }
        } else {
          const currentState = loadState();
          await client.query(`
            INSERT INTO app_state (key, data, updated_at)
            VALUES ('master_state', $1, NOW())
            ON CONFLICT (key) DO UPDATE
            SET data = EXCLUDED.data, updated_at = NOW();
          `, [JSON.stringify(currentState)]);
          console.log("Master state initialized in PostgreSQL database.");
        }

        // Restaurar nomina_store desde PostgreSQL si existe
        try {
          const resNom = await client.query(`SELECT data FROM app_state WHERE key = 'nomina_store' LIMIT 1;`);
          if (resNom.rows && resNom.rows.length > 0 && resNom.rows[0].data) {
            const dbNom = JSON.parse(resNom.rows[0].data);
            if (dbNom && typeof dbNom === 'object') {
              fs.writeFileSync('nomina_store.json', JSON.stringify(dbNom, null, 2), 'utf-8');
              console.log("Nomina store restored from PostgreSQL database.");
            }
          }
        } catch (nomErr: any) {
          console.warn("Notice: could not restore nomina_store from PostgreSQL:", nomErr.message);
        }
      } finally {
        client.release();
      }
    } catch (err: any) {
      console.warn("PostgreSQL notice (using local storage fallback):", err.message);
    }
  } else {
    console.log("No DATABASE_URL configured. Running with cloud/local persistence.");
  }

  // Google Cloud Firestore Integration (Automatic Zero-Cost Backup & Restore)
  try {
    const docRef = adminDb.collection('app_state').doc('master_state');
    const docSnap = await docRef.get();
    if (docSnap.exists) {
      const dataObj = docSnap.data();
      if (!_cachedState && dataObj && dataObj.data) {
        try {
          const fsState = JSON.parse(dataObj.data);
          if (fsState && typeof fsState === 'object' && Array.isArray(fsState.clients) && fsState.clients.length > 0) {
            if (!fsState.settings) fsState.settings = {};
            if (typeof fsState.settings.commissionRatePerson !== 'number') fsState.settings.commissionRatePerson = 1.5;
            if (typeof fsState.settings.commissionRateCompany !== 'number') fsState.settings.commissionRateCompany = 1.0;
            if (typeof fsState.settings.commissionAdjustmentMultiplier !== 'number') fsState.settings.commissionAdjustmentMultiplier = 1.0;
            _cachedState = fsState;
            fs.writeFileSync(STORE_FILE, JSON.stringify(fsState, null, 2));
            console.log("Master state restored from Google Cloud Firestore.");
          }
        } catch (parseErr) {
          console.error("Error parsing master state from Firestore:", parseErr);
        }
      }
    } else {
      const currentState = loadState();
      await docRef.set({
        data: JSON.stringify(currentState),
        updated_at: new Date().toISOString()
      });
      console.log("Master state initialized in Google Cloud Firestore.");
    }
  } catch (fsErr: any) {
    console.warn("Google Cloud Firestore notice (continuing with local state):", fsErr.message);
  }
  // Google Sheets Users Persistence (Persistencia 100% Permanente en tu Google Sheet)
  try {
    const currentState = loadState();
    await initUsersSyncOnStartup(currentState, saveState);
  } catch (sheetErr: any) {
    console.warn("Google Sheets Users notice (continuing with local state):", sheetErr.message);
  }
  // Helper para enriquecer logs de omisión con cliente y distancia GPS real (también recupera registros históricos)
  const calcHaversineMeters = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371e3;
    const p1 = (lat1 * Math.PI) / 180;
    const p2 = (lat2 * Math.PI) / 180;
    const dp = ((lat2 - lat1) * Math.PI) / 180;
    const dl = ((lon2 - lon1) * Math.PI) / 180;
    const a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
    return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
  };

  const normalizeNameForLookup = (s: string) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

  const enrichOmissionLog = (log: any, clients: any[]) => {
    if (!log || log.type !== 'omision') return log;
    const enriched = { ...log };
    if ((!enriched.clientName || !enriched.reason) && enriched.notes) {
      const m = String(enriched.notes).match(/Cliente omitido\s*\(([^)]+)\)\s*:\s*(.+)/i);
      if (m) {
        if (!enriched.reason) enriched.reason = m[1].trim();
        if (!enriched.clientName) enriched.clientName = m[2].trim();
      }
    }
    let matchedClient: any = null;
    if (enriched.clientId) {
      matchedClient = (clients || []).find((c: any) => String(c.id) === String(enriched.clientId));
    }
    if (!matchedClient && enriched.clientName) {
      const targetNorm = normalizeNameForLookup(enriched.clientName);
      matchedClient =
        (clients || []).find((c: any) => normalizeNameForLookup(c.name) === targetNorm) ||
        (clients || []).find((c: any) => {
          const cn = normalizeNameForLookup(c.name);
          return cn && targetNorm && (cn.includes(targetNorm) || targetNorm.includes(cn));
        });
    }
    if (matchedClient) {
      if (!enriched.clientId) enriched.clientId = matchedClient.id;
      if (!enriched.clientName) enriched.clientName = matchedClient.name;
      if ((!enriched.clientLat || !enriched.clientLng) && matchedClient.lat && matchedClient.lng) {
        enriched.clientLat = Number(matchedClient.lat);
        enriched.clientLng = Number(matchedClient.lng);
      }
    }
    if (
      (typeof enriched.distanceToClient !== 'number' || !Number.isFinite(enriched.distanceToClient)) &&
      enriched.lat &&
      enriched.lng &&
      enriched.clientLat &&
      enriched.clientLng
    ) {
      enriched.distanceToClient = calcHaversineMeters(
        Number(enriched.lat),
        Number(enriched.lng),
        Number(enriched.clientLat),
        Number(enriched.clientLng)
      );
    }
    return enriched;
  };

  // Google Sheets Tracking Persistence (Mente Colmena Permanente en tu Google Sheet)
  try {
    const currentState = loadState();
    console.log('[trackingSheetService] Sincronizando logs de tracking desde Google Sheet (Historial_GPS)...');
    const sheetLogs = await loadTrackingLogsFromSheet(2000);
    if (sheetLogs.length > 0) {
      const existingMap = new Map<string, any>();
      (currentState.trackingLogs || []).forEach((l: any) => {
        const k = l.id || `${l.routeId}_${l.timestamp}`;
        existingMap.set(k, enrichOmissionLog(l, currentState.clients || []));
      });
      sheetLogs.forEach((l: any) => {
        const k = l.id || `${l.routeId}_${l.timestamp}`;
        const prev = existingMap.get(k);
        // Preservar campos de auditoría ya conocidos al fusionar con la hoja
        const merged = prev ? { ...prev, ...l } : l;
        existingMap.set(k, enrichOmissionLog(merged, currentState.clients || []));
      });
      currentState.trackingLogs = Array.from(existingMap.values()).sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime()
      );
      saveState(currentState);
      console.log(`[trackingSheetService] Se sincronizaron ${currentState.trackingLogs.length} logs de tracking (Mente Colmena lista).`);
    }
  } catch (trackErr: any) {
    console.warn("Google Sheets Tracking notice (continuing with local state):", trackErr.message);
  }
  // Google Sheets Contabilidad Persistence & Sync (Módulo Contabilidad)
  try {
    await initContabilidadOnStartup();
    try {
      await initRHOnStartup();
      try {
        await initChecadasOnStartup();
        try {
          await sincronizarNominaSemanal(false);
          console.log("[nominaService] Nómina semanal inicializada.");
        } catch (nomErr: any) {
          console.warn("Nómina notice (continuing with local state):", nomErr.message);
        }
      } catch (checadasErr: any) {
        console.warn("Google Sheets Checadas notice (continuing with local state):", checadasErr.message);
      }
    } catch (rhErr: any) {
      console.warn("Google Sheets RH notice (continuing with local state):", rhErr.message);
    }
  } catch (contErr: any) {
    console.warn("Google Sheets Contabilidad notice (continuing with local state):", contErr.message);
  }

  // Google Sheets Predisposiciones de Zonas Persistence (Garantiza que nunca se pierdan asignaciones de rutas y días)
  try {
    const sheetZones = await loadZonesFromGoogleSheet();
    if (sheetZones) {
      const currentState = loadState();
      let changed = false;
      if (sheetZones.zoneOverrides && Object.keys(sheetZones.zoneOverrides).length > 0) {
        currentState.zoneOverrides = { ...(currentState.zoneOverrides || {}), ...(sheetZones.zoneOverrides || {}) };
        changed = true;
      }
      if (sheetZones.disabledZones && sheetZones.disabledZones.length > 0) {
        currentState.disabledZones = Array.from(new Set([...(sheetZones.disabledZones || [])]));
        changed = true;
      }
      if (changed) {
        saveState(currentState);
        console.log('[zonesSheetService] Predisposiciones de zonas restauradas desde Google Sheets al iniciar.');
      }
    }
  } catch (zErr: any) {
    console.warn("Google Sheets Zones notice (continuing with local state):", zErr.message);
  }

  // Google Sheets Asignación Fija de Rutas y Estatus Persistence (Sin SQL - Persistencia en Google Sheets)
  try {
    const sheetAssignments = await loadRouteAssignmentsFromGoogleSheet();
    const hasEmployees = !!(sheetAssignments && Object.keys(sheetAssignments.routeEmployees || {}).length > 0);
    const hasStatuses = !!(sheetAssignments && Object.keys(sheetAssignments.routeStatuses || {}).length > 0);
    if (sheetAssignments && (hasEmployees || hasStatuses)) {
      const currentState = loadState();
      if (!currentState.settings) currentState.settings = {};

      if (hasEmployees) {
        currentState.settings.routeEmployees = {
          ...(currentState.settings.routeEmployees || {}),
          ...sheetAssignments.routeEmployees
        };
      }
      if (Object.keys(sheetAssignments.baseSalaries || {}).length > 0) {
        currentState.settings.baseSalaries = {
          ...(currentState.settings.baseSalaries || {}),
          ...sheetAssignments.baseSalaries
        };
      }

      // Restaurar estatus Activa/Deshabilitada (isAuthorized, isDelivery, activeDays) desde Google Sheets
      if (hasStatuses) {
        const existingList = Array.isArray(currentState.routes) ? currentState.routes : [];
        if (existingList.length === 0 && Array.isArray(sheetAssignments.routeList) && sheetAssignments.routeList.length > 0) {
          currentState.routes = sheetAssignments.routeList.map((sr: any) => ({
            id: sr.id,
            name: sr.name,
            isAuthorized: Boolean(sr.isAuthorized),
            isDelivery: Boolean(sr.isDelivery),
            activeDays: Array.isArray(sr.activeDays) ? sr.activeDays : [...ALL_ROUTE_DAYS]
          }));
        } else {
          currentState.routes = existingList.map((r: any) => {
            const nameLower = String(r.name || '').trim().toLowerCase();
            const st =
              sheetAssignments.routeStatuses[String(r.id)] ||
              sheetAssignments.routeStatuses[r.name] ||
              sheetAssignments.routeStatuses[nameLower];
            if (st) {
              return {
                ...r,
                isAuthorized: Boolean(st.isAuthorized),
                isDelivery: Boolean(st.isDelivery),
                activeDays: st.activeDays !== undefined
                  ? st.activeDays
                  : (Array.isArray(r.activeDays) ? r.activeDays : [...ALL_ROUTE_DAYS])
              };
            }
            return r;
          });
        }
      }

      saveState(currentState);

      if (hasEmployees || Object.keys(sheetAssignments.baseSalaries || {}).length > 0) {
        try {
          const nomStore = loadNominaStore();
          if (!nomStore.rutaChoferesPermanentes) nomStore.rutaChoferesPermanentes = {};
          nomStore.rutaChoferesPermanentes = {
            ...nomStore.rutaChoferesPermanentes,
            ...sheetAssignments.routeEmployees
          };
          if (!nomStore.rutaSalariosPermanentes) nomStore.rutaSalariosPermanentes = {};
          nomStore.rutaSalariosPermanentes = {
            ...nomStore.rutaSalariosPermanentes,
            ...sheetAssignments.baseSalaries
          };
          saveNominaStore(nomStore);
        } catch (nomErr: any) {}
      }

      console.log(`[routeAssignments] ✅ Restauradas asignaciones (${Object.keys(sheetAssignments.routeEmployees || {}).length}) y estatus de rutas (${sheetAssignments.routeList?.length || Object.keys(sheetAssignments.routeStatuses || {}).length}) desde Google Sheets.`);
    }
  } catch (aErr: any) {
    console.warn("Google Sheets Asignación de Rutas notice (continuing with local state):", aErr.message);
  }

  // Google Sheets Clientes Sobre Pedido & Overrides Manuales Persistence (Nunca se pierden en reinicios/despliegues)
  try {
    const sheetClientOvs = await loadClientOverridesFromGoogleSheet();
    if (sheetClientOvs && sheetClientOvs.count > 0) {
      const currentState = loadState();
      if (!currentState.clientOverrides) currentState.clientOverrides = {};
      for (const [cid, sheetOv] of Object.entries(sheetClientOvs.overrides)) {
        const prevOv = currentState.clientOverrides[cid] || {};
        currentState.clientOverrides[cid] = { ...prevOv, ...sheetOv };
      }
      const onDemandSet = new Set(sheetClientOvs.onDemandIds.map((id) => Number(id)));
      if (Array.isArray(currentState.clients)) {
        currentState.clients.forEach((cl: any) => {
          const ov = currentState.clientOverrides[cl.id] || currentState.clientOverrides[String(cl.id)];
          if (!ov) return;
          if (ov.onDemand === true) {
            cl.onDemand = true;
            cl.onDemandUpdatedBy = ov.onDemandUpdatedBy || cl.onDemandUpdatedBy;
            cl.onDemandUpdatedAt = ov.onDemandUpdatedAt || cl.onDemandUpdatedAt;
            cl.assignedRouteId = undefined;
            cl.permanentRouteId = undefined;
            cl.assignedDay = undefined;
            cl.permanentDay = undefined;
            cl.assignedDays = undefined;
            cl.permanentDays = undefined;
          }
          if (ov.isActive === false) cl.isActive = false;
        });
      }
      if (onDemandSet.size > 0 && Array.isArray(currentState.visits)) {
        currentState.visits = currentState.visits.filter(
          (v: any) => !(onDemandSet.has(Number(v.clientId)) && !v.isExtra && v.status === 'PENDIENTE')
        );
      }
      saveState(currentState, { immediateRemote: true });
      console.log(`[clientOverridesSheet] ✅ Restaurados ${sheetClientOvs.count} overrides de clientes (${sheetClientOvs.onDemandIds.length} Sobre Pedido) desde Google Sheets al iniciar.`);
    }
  } catch (coErr: any) {
    console.warn("Google Sheets Clientes Sobre Pedido notice (continuing with local state):", coErr?.message);
  }

  // Google Sheets Trazabilidad de Producción (Pipeline 3/4 Fases - Sin SQL)
  try {
    await initPipelineOnStartup();
  } catch (pErr: any) {
    console.warn("Google Sheets Trazabilidad Producción notice:", pErr.message);
  }

  // Google Sheets Recetas Estándar y Parámetros de Alertas (sin alterar costeo)
  try {
    await initRecipesOnStartup();
  } catch (rErr: any) {
    console.warn("Google Sheets Recetas Estándar notice:", rErr.message);
  }

  // Solo hasta terminar la restauración completa desde Google Sheets habilitamos el chequeo semanal
  // (evita que un arranque en domingo/lunes recalcule rutas antes de leer Asignacion_Rutas y Predisposicion_Zonas)
  _isStartupInitialized = true;
  try {
    checkWeeklyReset(loadState());
  } catch (wkErr: any) {
    console.warn("[Reinicio Semanal] Aviso al verificar inicio de semana tras arranque:", wkErr?.message);
  }
}

function buildAllRoutesSheetPayload(curState: any, extraAssignments: any[] = []) {
  let nomStore: any = {};
  try {
    nomStore = loadNominaStore();
  } catch {}
  const empMap = {
    ...(nomStore?.rutaChoferesPermanentes || {}),
    ...(curState?.settings?.routeEmployees || {})
  };
  const salMap = {
    ...(nomStore?.rutaSalariosPermanentes || {}),
    ...(curState?.settings?.baseSalaries || {})
  };

  const byKey = new Map<string, any>();

  for (const r of (curState?.routes || [])) {
    const idStr = String(r.id);
    const nameStr = r.name || `Ruta ${idStr}`;
    const empNombre = empMap[nameStr] ?? empMap[idStr] ?? '';
    const salRaw = salMap[nameStr] ?? salMap[idStr];
    const salarioBase = (salRaw !== undefined && Number(salRaw) > 0) ? Number(salRaw) : 2200;
    byKey.set(idStr, {
      routeId: r.id,
      routeName: nameStr,
      empleadoNombre: empNombre,
      salarioBase,
      isAuthorized: r.isAuthorized !== false,
      isDelivery: r.isDelivery !== false,
      activeDays: Array.isArray(r.activeDays) ? r.activeDays : [...ALL_ROUTE_DAYS]
    });
  }

  // Combinar cualquier asignación adicional recibida (por ejemplo desde Nómina y Comisiones)
  for (const a of (extraAssignments || [])) {
    const idStr = String(a.routeId || '');
    const nameStr = a.routeName || (idStr.startsWith('Ruta') ? idStr : `Ruta ${idStr}`);
    let matchedKey: string | null = null;
    if (byKey.has(idStr)) {
      matchedKey = idStr;
    } else {
      for (const [k, v] of byKey.entries()) {
        if (v.routeName === nameStr) {
          matchedKey = k;
          break;
        }
      }
    }
    if (matchedKey) {
      const existing = byKey.get(matchedKey);
      byKey.set(matchedKey, {
        ...existing,
        empleadoNombre: a.empleadoNombre !== undefined ? String(a.empleadoNombre).trim() : existing.empleadoNombre,
        salarioBase: (a.salarioBase !== undefined && Number(a.salarioBase) > 0) ? Number(a.salarioBase) : existing.salarioBase
      });
    } else if (idStr) {
      byKey.set(idStr, {
        routeId: a.routeId,
        routeName: nameStr,
        empleadoNombre: a.empleadoNombre !== undefined ? String(a.empleadoNombre).trim() : '',
        salarioBase: (a.salarioBase !== undefined && Number(a.salarioBase) > 0) ? Number(a.salarioBase) : 2200,
        isAuthorized: a.isAuthorized === true,
        isDelivery: a.isDelivery === true
      });
    }
  }

  return Array.from(byKey.values());
}

function getMexicoCurrentWeekStartStr(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const y = Number(parts.find(p => p.type === 'year')?.value || new Date().getFullYear());
  const m = Number(parts.find(p => p.type === 'month')?.value || (new Date().getMonth() + 1));
  const d = Number(parts.find(p => p.type === 'day')?.value || new Date().getDate());
  const mxDate = new Date(Date.UTC(y, m - 1, d));
  const dow = mxDate.getUTCDay(); // 0=Dom, 1=Lun, ..., 6=Sab
  const diffToMonday = dow === 0 ? 6 : dow - 1;
  mxDate.setUTCDate(mxDate.getUTCDate() - diffToMonday);
  return mxDate.toISOString().split('T')[0];
}

export async function triggerWeeklyAutomatedSync(options: { preserveExplicitRoutes?: boolean } = {}) {
  if (_weeklySyncPromise) {
    console.log('[triggerWeeklyAutomatedSync] Ya existe un cálculo en curso; reutilizando ejecución activa para evitar condiciones de carrera.');
    return _weeklySyncPromise;
  }

  const runSync = async () => {
    try {
      const existingState = loadState();
      console.log("Iniciando cálculo automático semanal de rutas y sincronización con Odoo...");

      // 1. Fuente de verdad de rutas activas/deshabilitadas y días activos (Google Sheets Asignacion_Rutas)
      // Evita que un reinicio, respaldo antiguo o cron de domingo reactive rutas o días deshabilitados en Ajustes.
      let authoritativeRouteStatuses: Record<string, { isAuthorized: boolean; isDelivery: boolean; activeDays?: string[] }> | null = null;
      let routesForPlan = Array.isArray(existingState.routes) ? [...existingState.routes] : [];

      if (options.preserveExplicitRoutes) {
        authoritativeRouteStatuses = {};
        for (const r of routesForPlan) {
          const normalizedDays = normalizeActiveDaysList(r.activeDays);
          const st = {
            isAuthorized: r.isAuthorized !== false,
            isDelivery: r.isDelivery !== false,
            activeDays: normalizedDays !== undefined ? normalizedDays : [...ALL_ROUTE_DAYS]
          };
          authoritativeRouteStatuses[String(r.id)] = st;
          if (r.name) {
            authoritativeRouteStatuses[r.name] = st;
            authoritativeRouteStatuses[String(r.name).trim().toLowerCase()] = st;
          }
        }
      } else {
        try {
          const sheetAssignments = await loadRouteAssignmentsFromGoogleSheet();
          if (sheetAssignments && Object.keys(sheetAssignments.routeStatuses || {}).length > 0) {
            authoritativeRouteStatuses = sheetAssignments.routeStatuses;
            if (routesForPlan.length === 0 && Array.isArray(sheetAssignments.routeList) && sheetAssignments.routeList.length > 0) {
              routesForPlan = sheetAssignments.routeList.map((sr: any) => ({
                id: sr.id,
                name: sr.name,
                isAuthorized: Boolean(sr.isAuthorized),
                isDelivery: Boolean(sr.isDelivery),
                activeDays: Array.isArray(sr.activeDays) ? sr.activeDays : [...ALL_ROUTE_DAYS]
              }));
            } else {
              routesForPlan = routesForPlan.map((r: any) => {
                const nameLower = String(r.name || '').trim().toLowerCase();
                const st =
                  sheetAssignments.routeStatuses[String(r.id)] ||
                  sheetAssignments.routeStatuses[r.name] ||
                  sheetAssignments.routeStatuses[nameLower];
                return st
                  ? {
                      ...r,
                      isAuthorized: Boolean(st.isAuthorized),
                      isDelivery: Boolean(st.isDelivery),
                      activeDays: st.activeDays !== undefined
                        ? st.activeDays
                        : (Array.isArray(r.activeDays) ? r.activeDays : [...ALL_ROUTE_DAYS])
                    }
                  : r;
              });
            }
            console.log(
              '[triggerWeeklyAutomatedSync] Estatus autoritativo de rutas verificado desde Google Sheets:',
              routesForPlan.map((r: any) => `${r.name}(auth=${r.isAuthorized},deliv=${r.isDelivery},dias=${Array.isArray(r.activeDays) ? r.activeDays.length : 6}/6)`).join(', ')
            );
          }
        } catch (sheetRouteErr: any) {
          console.warn('[triggerWeeklyAutomatedSync] Aviso leyendo Asignacion_Rutas desde Sheets (usando estado local):', sheetRouteErr?.message);
        }

        // También verificar predisposiciones de zonas desde Google Sheets
        try {
          const sheetZones = await loadZonesFromGoogleSheet();
          if (sheetZones) {
            if (sheetZones.zoneOverrides && Object.keys(sheetZones.zoneOverrides).length > 0) {
              existingState.zoneOverrides = { ...(existingState.zoneOverrides || {}), ...sheetZones.zoneOverrides };
            }
            if (Array.isArray(sheetZones.disabledZones) && sheetZones.disabledZones.length > 0) {
              existingState.disabledZones = Array.from(new Set([...(existingState.disabledZones || []), ...sheetZones.disabledZones]));
            }
          }
        } catch (sheetZoneErr: any) {
          console.warn('[triggerWeeklyAutomatedSync] Aviso leyendo Predisposicion_Zonas desde Sheets:', sheetZoneErr?.message);
        }
      }

      // Siempre verificar clientes "Sobre Pedido" y overrides manuales desde Google Sheets antes de recalcular
      try {
        const sheetClientOvs = await loadClientOverridesFromGoogleSheet();
        if (sheetClientOvs && sheetClientOvs.count > 0) {
          if (!existingState.clientOverrides) existingState.clientOverrides = {};
          for (const [cid, sheetOv] of Object.entries(sheetClientOvs.overrides)) {
            const prevOv = existingState.clientOverrides[cid] || {};
            // Solo restaurar desde Sheets si el servidor no tiene un cambio más reciente en memoria
            const prevTs = prevOv.onDemandUpdatedAt ? Date.parse(prevOv.onDemandUpdatedAt) : 0;
            const sheetTs = sheetOv.onDemandUpdatedAt ? Date.parse(sheetOv.onDemandUpdatedAt) : 0;
            if (prevOv.onDemand === false && prevTs > sheetTs) continue;
            existingState.clientOverrides[cid] = { ...prevOv, ...sheetOv };
          }
        }
      } catch (sheetCoErr: any) {
        console.warn('[triggerWeeklyAutomatedSync] Aviso leyendo Clientes_Sobre_Pedido desde Sheets:', sheetCoErr?.message);
      }

      try {
        await syncCommissions();
      } catch (commErr) {
        console.warn("Non-fatal error in syncCommissions:", commErr);
      }

      const plan = await generateMasterPlan(
        routesForPlan,
        existingState.clientOverrides || {},
        existingState.disabledZones || [],
        existingState.visits || [],
        existingState.zoneOverrides || {},
        authoritativeRouteStatuses
      );

      // Persistir permanentemente los días fidelizados de la etiqueta de Odoo en clientOverrides
      // (respetando clientes que tengan un override manual temporal explícito en la app)
      plan.clients.forEach((cl: any) => {
        if (cl.permanentDays && cl.permanentDays.length > 0) {
          if (!existingState.clientOverrides) existingState.clientOverrides = {};
          if (existingState.clientOverrides[cl.id]?.manualDayOverride === true) return;
          existingState.clientOverrides[cl.id] = {
            ...(existingState.clientOverrides[cl.id] || {}),
            permanentDays: cl.permanentDays,
            permanentDay: cl.permanentDay || cl.permanentDays[0],
            assignedDays: cl.permanentDays,
            assignedDay: cl.permanentDay || cl.permanentDays[0],
            visitFrequency: cl.visitFrequency || cl.permanentDays.length
          };
        }
      });

      const state = {
        clients: plan.clients,
        visits: plan.visits,
        routes: plan.routes,
        syncLogs: plan.logs,
        routeGeometries: plan.routeGeometries || {},
        routeMetrics: plan.routeMetrics || {},
        disabledZones: existingState.disabledZones || [],
        clientOverrides: existingState.clientOverrides || {},
        zoneOverrides: existingState.zoneOverrides || {},
        settings: existingState.settings || { closeTime: "18:00" },
        users: existingState.users || [],
        trackingLogs: existingState.trackingLogs || [],
        unregisteredClientReports: existingState.unregisteredClientReports || [],
        lastWeekReset: existingState.lastWeekReset || getMexicoCurrentWeekStartStr(),
        lastSync: new Date().toISOString(),
        stateVersion: Date.now()
      };
      saveState(state, { immediateRemote: true });
      console.log("Cálculo automático semanal completado con éxito.");

      // Respaldo asíncrono permanente de planes y rutas semanales en Google Sheets
      syncRoutePlanToGoogleSheet(state).catch(e => {
        console.error("[routePlansSheetService] Error asíncrono volcando plan a Google Sheets:", e.message);
      });

      return state;
    } catch (error: any) {
      console.error("Error en triggerWeeklyAutomatedSync:", error);
      throw error;
    } finally {
      _weeklySyncPromise = null;
    }
  };

  _weeklySyncPromise = runSync();
  return _weeklySyncPromise;
}

function checkWeeklyReset(state: any) {
  // No disparar reinicio semanal antes de restaurar Asignacion_Rutas y Predisposicion_Zonas desde Google Sheets
  if (!_isStartupInitialized) return;

  const currentWeekStartStr = getMexicoCurrentWeekStartStr();

  if (state.lastWeekReset !== currentWeekStartStr) {
    console.log(`[Reinicio Semanal] Semana anterior: ${state.lastWeekReset}, Nueva semana (MX): ${currentWeekStartStr}. Limpiando visitas extras y reiniciando visitas regulares a PENDIENTE.`);
    if (state.visits && state.visits.length > 0) {
      // Las visitas extras / sobre pedido son puntuales de la semana; no se arrastran a la semana siguiente
      state.visits = state.visits.filter((v: any) => !v.isExtra);
      state.visits.forEach((v: any) => {
        v.status = 'PENDIENTE';
        v.updatedAt = Date.now();
      });
    }
    state.lastWeekReset = currentWeekStartStr;
    saveState(state);

    // Trigger automated route plan recalculation in background (respeta Asignacion_Rutas desde Google Sheets)
    if (!_weeklySyncPromise) {
      setTimeout(() => {
        triggerWeeklyAutomatedSync().catch(e => console.error("Error en sincronización automática de inicio de semana:", e));
      }, 2000);
    }
  }
}

export function loadState(): AppState {
  let state: any = _cachedState;
  if (!state) {
    state = { clients: [], visits: [], routes: [], users: [], trackingLogs: [], disabledZones: [], clientOverrides: {}, zoneOverrides: {}, settings: { closeTime: "18:00", commissionRatePerson: 1.5, commissionRateCompany: 1.0, commissionAdjustmentMultiplier: 1.0 }, lastSync: null, lastWeekReset: null };
    const candidates = [STORE_FILE, 'data_store.backup.json', 'backup_live_state.json'];
    for (const f of candidates) {
      if (fs.existsSync(f)) {
        try {
          const parsed = JSON.parse(fs.readFileSync(f, 'utf8'));
          if (parsed && Array.isArray(parsed.clients) && parsed.clients.length > 0) {
            state = parsed;
            break;
          }
        } catch (e) {
          console.error("Error loading candidate state from", f, e);
        }
      }
    }
  }

  if (!state.settings) state.settings = {};
  if (typeof state.settings.commissionRatePerson !== 'number') state.settings.commissionRatePerson = 1.5;
  if (typeof state.settings.commissionRateCompany !== 'number') state.settings.commissionRateCompany = 1.0;
  if (typeof state.settings.commissionAdjustmentMultiplier !== 'number') state.settings.commissionAdjustmentMultiplier = 1.0;

  // Always check weekly reset even when cached state is present!
  checkWeeklyReset(state);

  if (!state.users || state.users.length === 0) {
    state.users = [
      { id: 1, username: 'Administrador', role: 'admin', password: 'Admin.1234' },
      { id: 2, username: 'Supervisor', role: 'supervisor', password: 'Super.1234' },
      { id: 3, username: 'Ruta 1', role: 'operator', password: 'Ruta1.1234' },
      { id: 4, username: 'Ruta 2', role: 'operator', password: 'Ruta2.1234' },
      { id: 5, username: 'Ruta 3', role: 'operator', password: 'Ruta3.1234' },
      { id: 6, username: 'Ruta 4', role: 'operator', password: 'Ruta4.1234' },
      { id: 7, username: 'Ruta 5', role: 'operator', password: 'Ruta5.1234' }
    ];
    saveState(state);
  }

  // Ensure dedicated supervision and production accounts exist
  const defaultAccounts = [
    { username: 'Gerencia', role: 'gerencia', password: 'Gerencia.1234' },
    { username: 'Supervisor Rutas', role: 'supervisor_rutas', password: 'Rutas.1234' },
    { username: 'Supervisor Planta', role: 'supervisor_produccion', password: 'Planta.1234' },
    { username: 'Operador Planta', role: 'produccion', password: 'Produccion.1234' },
    { username: 'Operador Línea', role: 'produccion_linea', password: 'Linea.1234' },
    { username: 'Auxiliar Contable', role: 'auxiliar_contable', password: 'Contable.1234' },
    { username: 'Recursos Humanos', role: 'rh', password: 'Rh.1234' }
  ];

  let usersUpdated = false;
  defaultAccounts.forEach(acc => {
    const exists = (state.users || []).some((u: any) =>
      u.username?.toLowerCase() === acc.username.toLowerCase()
    );
    if (!exists) {
      if (!state.users) state.users = [];
      state.users.push({ id: Date.now() + Math.floor(Math.random() * 1000), ...acc });
      usersUpdated = true;
    }
  });
  if (usersUpdated) {
    saveState(state);
    saveUsersToGoogleSheet(state.users).catch(e => console.error('[usersSheetService] Error saving default accounts:', e));
  }

  if (!state.stateVersion) {
    state.stateVersion = Date.now();
  }

  _cachedState = state;
  return state;
}

// Caché de respuesta serializada + comprimida para GET /api/data (evita re-serializar en cada petición)
let _apiDataCache: { version: number; jsonStr: string; gzipBuf: Buffer | null } | null = null;
let _saveDiskTimer: ReturnType<typeof setTimeout> | null = null;
let _remotePersistTimer: ReturnType<typeof setTimeout> | null = null;
let _diskWriteInFlight = false;
let _pendingDiskFlush = false;
let _forceNextRemotePersist = false;
let _lastBackupWriteAt = 0;
let _lastRemotePersistAt = 0;
const BACKUP_THROTTLE_MS = 5 * 60 * 1000; // Respaldo backup/cifrado local cada 5 min sin bloquear Event Loop
const REMOTE_PERSIST_THROTTLE_MS = 15 * 1000; // Evita saturar Firestore/PG en ráfagas de GPS (con reintento garantizado)

function persistStateRemotely(serialized: string): void {
  _lastRemotePersistAt = Date.now();
  if (_remotePersistTimer) {
    clearTimeout(_remotePersistTimer);
    _remotePersistTimer = null;
  }
  try {
    adminDb.collection('app_state').doc('master_state').set({
      data: serialized,
      updated_at: new Date().toISOString()
    }).catch((err: any) => {
      console.warn('[persistStateRemotely] Aviso Firestore:', err?.message || err);
    });
  } catch {}

  if (process.env.DATABASE_URL) {
    pool.query(`
      INSERT INTO app_state (key, data, updated_at)
      VALUES ('master_state', $1, NOW())
      ON CONFLICT (key) DO UPDATE
      SET data = EXCLUDED.data, updated_at = NOW();
    `, [serialized]).catch((err: any) => {
      console.warn("Notice: could not persist state to PostgreSQL:", err.message);
    });
  }
}

async function flushStateToDiskAsync(): Promise<void> {
  if (_diskWriteInFlight) {
    _pendingDiskFlush = true;
    return;
  }
  const snapshot = _cachedState;
  if (!snapshot) return;

  const shouldForceRemote = _forceNextRemotePersist;
  _forceNextRemotePersist = false;
  _diskWriteInFlight = true;
  _pendingDiskFlush = false;
  try {
    const serialized = JSON.stringify(snapshot);
    const tmpFile = `${STORE_FILE}.tmp`;
    await fs.promises.writeFile(tmpFile, serialized, 'utf8');
    await fs.promises.rename(tmpFile, STORE_FILE);

    const now = Date.now();
    if (now - _lastBackupWriteAt >= BACKUP_THROTTLE_MS) {
      _lastBackupWriteAt = now;
      const bkpTmp = 'data_store.backup.json.tmp';
      fs.promises
        .writeFile(bkpTmp, serialized, 'utf8')
        .then(() => fs.promises.rename(bkpTmp, 'data_store.backup.json'))
        .catch(() => {});
      saveLocalEncryptedBackupAsync(serialized).catch(() => {});
    }

    const elapsedRemote = now - _lastRemotePersistAt;
    if (shouldForceRemote || elapsedRemote >= REMOTE_PERSIST_THROTTLE_MS) {
      persistStateRemotely(serialized);
    } else if (!_remotePersistTimer) {
      // Garantizar que NUNCA se pierda el último cambio aunque caiga dentro de la ventana de 15 s
      const waitMs = Math.max(500, REMOTE_PERSIST_THROTTLE_MS - elapsedRemote + 100);
      _remotePersistTimer = setTimeout(() => {
        _remotePersistTimer = null;
        if (_cachedState) {
          persistStateRemotely(JSON.stringify(_cachedState));
        }
      }, waitMs);
    }
  } catch (e) {
    console.error("Error writing data_store.json", e);
  } finally {
    _diskWriteInFlight = false;
    if (_pendingDiskFlush) {
      _pendingDiskFlush = false;
      setImmediate(() => {
        flushStateToDiskAsync().catch(() => {});
      });
    }
  }
}

function flushStateSyncOnShutdown() {
  if (_saveDiskTimer) {
    clearTimeout(_saveDiskTimer);
    _saveDiskTimer = null;
  }
  if (_remotePersistTimer) {
    clearTimeout(_remotePersistTimer);
    _remotePersistTimer = null;
  }
  if (!_cachedState) return;
  try {
    const serialized = JSON.stringify(_cachedState);
    fs.writeFileSync(STORE_FILE, serialized, 'utf8');
    fs.writeFileSync('data_store.backup.json', serialized, 'utf8');
    saveLocalEncryptedBackup(serialized);
  } catch (e) {
    console.error('Error flushing state on shutdown:', e);
  }
}

process.once('SIGTERM', () => {
  flushStateSyncOnShutdown();
  process.exit(0);
});
process.once('SIGINT', () => {
  flushStateSyncOnShutdown();
  process.exit(0);
});

export function saveState(state: any, options?: { immediateRemote?: boolean }) {
  // Evitar crecimiento ilimitado de logs informativos de sincronización (conserva últimos 200)
  if (Array.isArray(state.syncLogs) && state.syncLogs.length > 200) {
    state.syncLogs = state.syncLogs.slice(-200);
  }

  state.stateVersion = Date.now();
  _cachedState = state;
  _apiDataCache = null;

  if (options?.immediateRemote) {
    _forceNextRemotePersist = true;
  }

  if (_saveDiskTimer) {
    clearTimeout(_saveDiskTimer);
  }
  _saveDiskTimer = setTimeout(() => {
    _saveDiskTimer = null;
    flushStateToDiskAsync().catch(() => {});
  }, options?.immediateRemote ? 50 : 600);
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(compression({ threshold: 1024, level: 6 }));
  app.use(express.json({ limit: '50mb' }));
  await initPersistentDatabase();
  startOdooSync();
  startDriveBackupCron(loadState, loadLocalPayrolls);

  // Automated Cron for Sunday and Monday 3:00 AM (Hora México)
  cron.schedule('0 3 * * 0,1', async () => {
    console.log('[Cron] Ejecutando sincronización y cálculo de rutas de inicio de semana (America/Mexico_City)...');
    try {
      await triggerWeeklyAutomatedSync();
    } catch (e) {
      console.error('[Cron] Error en sincronización semanal programada:', e);
    }
  }, { timezone: 'America/Mexico_City' });

  // Automated Daily Cron at 3:30 AM (Madrugada hora México): Sincronización del catálogo de productos de Odoo a Google Sheets
  cron.schedule('30 3 * * *', async () => {
    console.log('[Cron Diario 03:30 AM MX] Sincronizando catálogo de productos lácteos desde Odoo hacia Google Sheets...');
    try {
      const res = await syncProductsToGoogleSheet();
      await syncOdooMasterCatalog({ syncToSheet: true }).catch(() => {});
      invalidateForecastCache();
      console.log(`[Cron Diario] Catálogo de productos sincronizado con éxito: ${res.count} productos en pestaña Catalogo_Productos.`);
    } catch (err: any) {
      console.error('[Cron Diario] Error en sincronización diaria de productos:', err.message);
    }
  }, { timezone: 'America/Mexico_City' });

  // Cron cada 5 minutos: Sincronización incremental bidireccional de Cotizaciones y Compras desde Odoo (write_date delta)
  cron.schedule('*/5 * * * *', async () => {
    try {
      await syncPurchasesAndQuotationsFromOdoo({ incremental: true, syncToSheet: true });
    } catch (err: any) {
      console.warn('[Cron Sync Odoo PO 5m] Aviso:', err?.message);
    }
  }, { timezone: 'America/Mexico_City' });

  // Cron cada 15 minutos: Refresco de Catálogo Maestro Odoo y existencias reales WH/Stock (ID 8)
  cron.schedule('*/15 * * * *', async () => {
    try {
      await syncOdooMasterCatalog({ syncToSheet: false });
    } catch (err: any) {
      console.warn('[Cron Sync Catálogo Odoo 15m] Aviso:', err?.message);
    }
  }, { timezone: 'America/Mexico_City' });

  // Precarga inicial del Catálogo Maestro Odoo y Cotizaciones/Compras tras arranque del servidor
  setTimeout(() => {
    syncOdooMasterCatalog({ syncToSheet: false })
      .then(() => syncPurchasesAndQuotationsFromOdoo({ incremental: true, daysBack: 60, syncToSheet: false }))
      .then((r) => console.log(`[odooPurchasesSync] Precarga inicial lista: ${r.message}`))
      .catch((err: any) => console.warn('[odooPurchasesSync] Aviso precarga inicial:', err?.message));
  }, 12000);

  // Automated Daily Cron at 3:40 AM (Madrugada hora México): Sincronización del catálogo de clientes de Odoo a Google Sheets
  cron.schedule('40 3 * * *', async () => {
    console.log('[Cron Diario 03:40 AM MX] Sincronizando catálogo de clientes desde Odoo hacia Google Sheets...');
    try {
      const res = await syncClientsToGoogleSheet();
      console.log(`[Cron Diario] Catálogo de clientes sincronizado con éxito: ${res.count} clientes en pestaña Catalogo_Clientes.`);
    } catch (err: any) {
      console.error('[Cron Diario] Error en sincronización diaria de clientes:', err.message);
    }
  }, { timezone: 'America/Mexico_City' });

  // Automated Weekly Cron every Sunday at 12:00 PM (Mediodía hora México):
  // Actualización automática del Análisis de Clientes (ventana 200 días + zonas apagadas)
  cron.schedule('0 12 * * 0', async () => {
    console.log('[Cron Dominical 12:00 PM MX] Actualizando Análisis de Clientes (200 días + Zonas Apagadas)...');
    try {
      const result = await refreshClientAnalysis200d({
        state: loadState(),
        trigger: 'cron_domingo_12pm',
        syncToSheet: true
      });
      await generateClientAnalysisPdfBuffer(result).catch(() => {});
      invalidateFormatosCache();
      console.log(
        `[Cron Dominical 12:00 PM MX] ✅ Análisis actualizado: ${result.summary.totalClients} clientes (Activos: ${result.summary.byStatus.activo}, En Riesgo: ${result.summary.byStatus.en_riesgo}, Críticos: ${result.summary.byStatus.critico}, Dormidos: ${result.summary.byStatus.dormido}, Sin Venta 200d: ${result.summary.byStatus.sin_venta}, Zona Apagada: ${result.summary.byStatus.zona_apagada}).`
      );
    } catch (err: any) {
      console.error('[Cron Dominical 12:00 PM MX] Error en actualización automática de análisis de clientes:', err.message);
    }
  }, { timezone: 'America/Mexico_City' });

  // Precarga en segundo plano del Análisis de Clientes (200 días) si no existe caché local al arrancar
  if (!loadLocalClientAnalysis()) {
    setTimeout(() => {
      refreshClientAnalysis200d({
        state: loadState(),
        trigger: 'startup_warmup',
        syncToSheet: false
      })
        .then((res) =>
          console.log(
            `[clientAnalysisService] Precarga inicial lista: ${res.summary.totalClients} clientes (${res.summary.byStatus.zona_apagada} en Zona Apagada).`
          )
        )
        .catch((err: any) =>
          console.warn('[clientAnalysisService] Aviso en precarga inicial:', err.message)
        );
    }, 8000);
  }

  const PORT = parseInt(String(process.env.PORT || 3000), 10);

  // Sync / Calculate Routes
  app.post('/api/sync', async (req, res) => {
    try {
      const isExplicitRouteUpdate = req.body?.updateRoutes === true && Array.isArray(req.body?.routes);
      if (req.body?.zoneOverrides || req.body?.clientOverrides || req.body?.disabledZones || isExplicitRouteUpdate) {
        const existing = loadState();
        if (isExplicitRouteUpdate) {
          existing.routes = req.body.routes.map((r: any) => {
            const normalizedDays = normalizeActiveDaysList(r.activeDays);
            return {
              ...r,
              isAuthorized: Boolean(r.isAuthorized),
              isDelivery: Boolean(r.isDelivery),
              activeDays: normalizedDays !== undefined ? normalizedDays : [...ALL_ROUTE_DAYS]
            };
          });
        }
        if (req.body?.zoneOverrides) {
          existing.zoneOverrides = { ...(existing.zoneOverrides || {}), ...req.body.zoneOverrides };
        }
        if (req.body?.clientOverrides && typeof req.body.clientOverrides === 'object') {
          if (!existing.clientOverrides) existing.clientOverrides = {};
          for (const [cid, incomingOv] of Object.entries(req.body.clientOverrides)) {
            if (!incomingOv || typeof incomingOv !== 'object') continue;
            const prevOv = existing.clientOverrides[cid] || {};
            const mergedOv: any = { ...prevOv, ...(incomingOv as any) };
            // Blindaje: POST /api/sync nunca debe borrar onDemand=true por una copia vieja del navegador;
            // la modalidad "Sobre Pedido" solo se cambia en sus endpoints dedicados con verificación de rol.
            if (prevOv.onDemand === true) {
              mergedOv.onDemand = true;
              mergedOv.onDemandUpdatedBy = prevOv.onDemandUpdatedBy || mergedOv.onDemandUpdatedBy;
              mergedOv.onDemandUpdatedAt = prevOv.onDemandUpdatedAt || mergedOv.onDemandUpdatedAt;
              mergedOv.assignedRouteId = null;
              mergedOv.permanentRouteId = null;
              mergedOv.assignedDay = null;
              mergedOv.permanentDay = null;
              mergedOv.assignedDays = null;
              mergedOv.permanentDays = null;
            }
            existing.clientOverrides[cid] = mergedOv;
          }
        }
        if (req.body?.disabledZones) {
          existing.disabledZones = req.body.disabledZones;
        }
        saveState(existing);
        if (isExplicitRouteUpdate) {
          await saveRouteAssignmentsToGoogleSheet(
            buildAllRoutesSheetPayload(existing),
            'Ajustes (Recálculo Rutas)'
          ).catch(err => console.error('[sync] Error respaldando estatus de rutas en Google Sheets:', err));
        }
      }
      const state = await triggerWeeklyAutomatedSync({ preserveExplicitRoutes: isExplicitRouteUpdate });
      res.json({ success: true, state });
    } catch (error: any) {
      console.error(error);
      res.status(500).json({ error: error.message });
    }
  });

  // Exportar / sincronizar manualmente el plan de rutas actual a Google Sheets
  app.post('/api/routes/sync-sheet', async (req, res) => {
    try {
      const state = loadState();
      const result = await syncRoutePlanToGoogleSheet(state);
      res.json(result);
    } catch (err: any) {
      console.error(err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get('/api/data/delta', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const since = parseInt(req.query.since as string) || 0;
    const clientVersion = parseInt(req.query.version as string) || 0;
    const state = loadState();

    // Ruta rápida O(1): si la versión del cliente coincide exactamente con el servidor,
    // evitar escanear arreglos completos ni parsear timestamps de trackingLogs.
    if (clientVersion && clientVersion === state.stateVersion) {
      return res.json({
        needsFullSync: false,
        unchanged: true,
        stateVersion: state.stateVersion,
        visits: [],
        trackingLogs: []
      });
    }

    const needsFullSync = !clientVersion || clientVersion !== state.stateVersion;

    if (needsFullSync) {
      res.json({
        needsFullSync: true,
        stateVersion: state.stateVersion,
        clients: state.clients || [],
        users: state.users || [],
        settings: state.settings || {},
        routes: state.routes || [],
        routeGeometries: state.routeGeometries || {},
        routeMetrics: state.routeMetrics || {},
        disabledZones: state.disabledZones || [],
        clientOverrides: state.clientOverrides || {},
        zoneOverrides: state.zoneOverrides || {},
        visits: state.visits || [],
        trackingLogs: state.trackingLogs || [],
        unregisteredClientReports: state.unregisteredClientReports || []
      });
    } else {
      const deltaVisits = (state.visits || []).filter((v: any) => v.updatedAt && v.updatedAt >= since);
      const deltaLogs = (state.trackingLogs || []).filter((l: any) => {
        if (!since) return true;
        const t = new Date(l.timestamp).getTime();
        return isNaN(t) || t >= since;
      });
      res.json({
        needsFullSync: false,
        stateVersion: state.stateVersion,
        visits: deltaVisits,
        trackingLogs: deltaLogs
      });
    }
  });

  app.get('/api/data', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const state = loadState();
    const version = Number(state.stateVersion || 0);
    if (!_apiDataCache || _apiDataCache.version !== version) {
      const jsonStr = JSON.stringify(state);
      let gzipBuf: Buffer | null = null;
      try {
        gzipBuf = zlib.gzipSync(Buffer.from(jsonStr, 'utf8'), { level: 6 });
      } catch {
        gzipBuf = null;
      }
      _apiDataCache = { version, jsonStr, gzipBuf };
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    const acceptEnc = String(req.headers['accept-encoding'] || '');
    if (_apiDataCache.gzipBuf && acceptEnc.includes('gzip')) {
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      return res.send(_apiDataCache.gzipBuf);
    }
    return res.send(_apiDataCache.jsonStr);
  });

  app.get('/api/tracking', async (req, res) => {
    try {
      if (db) {
        const logs = await db.select().from(gpsLogs).orderBy(desc(gpsLogs.timestamp)).limit(10000);
        if (logs && logs.length > 0) {
          return res.json(logs);
        }
      }
    } catch(e) {
      // Continuar con fallback local/sheets
    }
    const state = loadState();
    res.json(state.trackingLogs || []);
  });


  app.post('/api/tracking', async (req, res) => {
    try {
      const log = req.body;
      if (!log.timestamp) log.timestamp = new Date().toISOString();
      if (!log.id) log.id = Math.random().toString(36).substr(2, 9);

      await db.insert(gpsLogs).values({
        routeId: log.routeId || 1,
        lat: log.lat || 0,
        lng: log.lng || 0,
        timestamp: new Date(log.timestamp)
      }).catch(() => {});
      
      const state = loadState();
      if (!state.trackingLogs) state.trackingLogs = [];
      // Si es omisión y llegó sin distancia o sin coordenadas del cliente, calcularlas contra state.clients
      if (log.type === 'omision') {
        if ((!log.clientName || !log.reason) && log.notes) {
          const m = String(log.notes).match(/Cliente omitido\s*\(([^)]+)\)\s*:\s*(.+)/i);
          if (m) {
            if (!log.reason) log.reason = m[1].trim();
            if (!log.clientName) log.clientName = m[2].trim();
          }
        }
        const matchedClient =
          (log.clientId ? (state.clients || []).find((c: any) => String(c.id) === String(log.clientId)) : null) ||
          (log.clientName
            ? (state.clients || []).find((c: any) => String(c.name || '').trim().toLowerCase() === String(log.clientName).trim().toLowerCase())
            : null);
        if (matchedClient) {
          if (!log.clientId) log.clientId = matchedClient.id;
          if (!log.clientName) log.clientName = matchedClient.name;
          if ((!log.clientLat || !log.clientLng) && matchedClient.lat && matchedClient.lng) {
            log.clientLat = Number(matchedClient.lat);
            log.clientLng = Number(matchedClient.lng);
          }
        }
        if (
          (typeof log.distanceToClient !== 'number' || !Number.isFinite(log.distanceToClient)) &&
          log.lat &&
          log.lng &&
          log.clientLat &&
          log.clientLng
        ) {
          const R = 6371e3;
          const p1 = (Number(log.lat) * Math.PI) / 180;
          const p2 = (Number(log.clientLat) * Math.PI) / 180;
          const dp = ((Number(log.clientLat) - Number(log.lat)) * Math.PI) / 180;
          const dl = ((Number(log.clientLng) - Number(log.lng)) * Math.PI) / 180;
          const a = Math.sin(dp / 2) * Math.sin(dp / 2) + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) * Math.sin(dl / 2);
          log.distanceToClient = Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
        }
      }
      state.trackingLogs.push(log);
      saveState(state);

      // Respaldo asíncrono permanente en Google Sheets
      appendTrackingLogsToSheet([log]).catch(e => {
        console.error('[trackingSheetService] Error asíncrono guardando log:', e.message);
      });
      
      res.json({ success: true });
    } catch(e) {
      res.status(500).json({ error: 'Failed' });
    }
  });

  
  app.post('/api/visits/reorder', (req, res) => {
    const { newVisits } = req.body;
    const state = loadState();
    
    // We only want to update the visits order/array, or just merge them
    // Assuming newVisits has the fully updated array
    if (newVisits && Array.isArray(newVisits)) {
      const now = Date.now();
      newVisits.forEach((v: any) => v.updatedAt = now);
      state.visits = newVisits;
      saveState(state);
      res.json({ success: true });
    } else {
      res.status(400).json({ error: "Invalid payload" });
    }
  });

  // Reordenamiento automático por vías reales (OSRM) desde la ubicación GPS actual del vehículo
  app.post('/api/visits/resequence-road', async (req, res) => {
    try {
      const routeId = Number(req.body?.routeId);
      const day = String(req.body?.day || '').trim();
      const lat = Number(req.body?.lat);
      const lng = Number(req.body?.lng);

      if (!routeId || !day || !Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
        return res.status(400).json({ error: 'Parámetros inválidos (routeId, day, lat, lng requeridos)' });
      }

      const state = loadState();
      const pendingIndices: number[] = [];
      const pendingVisits: any[] = [];
      (state.visits || []).forEach((v: any, idx: number) => {
        if (v.routeId === routeId && v.day === day && v.status === 'PENDIENTE') {
          pendingIndices.push(idx);
          pendingVisits.push(v);
        }
      });

      if (pendingVisits.length === 0) {
        return res.json({ success: true, unchanged: true, count: 0 });
      }

      const withCoords: { id: number; lat: number; lng: number; _visit: any }[] = [];
      const withoutCoords: any[] = [];
      pendingVisits.forEach((v, i) => {
        if (v.lat && v.lng && Number(v.lat) !== 0 && Number(v.lng) !== 0) {
          withCoords.push({ id: i + 1, lat: Number(v.lat), lng: Number(v.lng), _visit: v });
        } else {
          withoutCoords.push(v);
        }
      });

      if (withCoords.length === 0) {
        return res.json({ success: true, unchanged: true, count: pendingVisits.length });
      }

      const optResult = await optimizeRouteOrderWithRoads(
        withCoords,
        { lat, lng },
        { skipDiskCache: true }
      );

      // Si OSRM no respondió, conservar la secuencia vial existente sin degradar a lineal
      if (optResult.metrics.source !== 'osrm') {
        return res.json({
          success: true,
          unchanged: true,
          source: 'preserved',
          count: pendingVisits.length
        });
      }

      const reorderedPending = [...optResult.ordered.map((item) => item._visit), ...withoutCoords];
      const now = Date.now();
      const updatedVisits = [...state.visits];
      pendingIndices.forEach((origIdx, pos) => {
        if (reorderedPending[pos]) {
          updatedVisits[origIdx] = { ...reorderedPending[pos], updatedAt: now };
        }
      });
      state.visits = updatedVisits;

      const geomKey = `${routeId}_${day}`;
      if (!state.routeGeometries) state.routeGeometries = {};
      if (!state.routeMetrics) state.routeMetrics = {};
      if (optResult.polyline) {
        state.routeGeometries[geomKey] = optResult.polyline;
      }
      state.routeMetrics[geomKey] = optResult.metrics;

      saveState(state);

      return res.json({
        success: true,
        unchanged: false,
        source: 'osrm',
        count: reorderedPending.length,
        visits: state.visits,
        routeGeometries: state.routeGeometries,
        routeMetrics: state.routeMetrics,
        stateVersion: state.stateVersion
      });
    } catch (err: any) {
      console.error('[resequence-road] Error reordenando por vías reales:', err?.message || err);
      return res.status(500).json({ error: 'Error al reordenar por vías reales' });
    }
  });

  app.post('/api/visit/status', (req, res) => {
    const { visitId, status } = req.body;
    const state = loadState();
    const visit = state.visits.find((v: any) => v.id === visitId);
    if (visit) {
      visit.status = status;
      visit.updatedAt = Date.now();
      saveState(state);
      res.json({ success: true, visit });
    } else {
      res.status(404).json({ error: "Visit not found" });
    }
  });

  // Acceso directo optimizado a TPV de Odoo para el rutero
  const ROUTE_TO_CONFIG_MAP: Record<number, number> = { 1: 1, 2: 2, 3: 3, 4: 5, 5: 9 };

  app.get('/api/pos/open/:routeId', async (req, res) => {
    const routeId = parseInt(req.params.routeId);
    if (!isNaN(routeId) && routeId > 0) {
      const configId = ROUTE_TO_CONFIG_MAP[routeId] || routeId;
      // Redirección limpia directa a la sesión TPV configurada sin sobreescribir el usuario de una sesión activa
      return res.redirect(`https://lacteos-trujillos2.odoo.com/pos/ui?config_id=${configId}`);
    }
    return res.redirect('https://lacteos-trujillos2.odoo.com/pos/ui');
  });

  // Credenciales unificadas de Odoo para POS en campo
  app.get('/api/pos/credentials', (req, res) => {
    res.json({
      instanceUrl: 'https://lacteos-trujillos2.odoo.com/odoo',
      login: 'lacteostrujillosrutas@gmail.com',
      password: 'Rutas.1234'
    });
  });

  app.post('/api/routes/:id', async (req, res) => {
    const { id } = req.params;
    const { isDelivery, isAuthorized, activeDays } = req.body;
    const state = loadState();
    const route = state.routes.find((r: any) => String(r.id) === String(id));
    if (route) {
      if (isDelivery !== undefined) route.isDelivery = Boolean(isDelivery);
      if (isAuthorized !== undefined) route.isAuthorized = Boolean(isAuthorized);
      if (activeDays !== undefined) {
        const normalizedDays = normalizeActiveDaysList(activeDays);
        route.activeDays = normalizedDays !== undefined ? normalizedDays : [...ALL_ROUTE_DAYS];
      }
      saveState(state);
      // Respaldar permanentemente en Google Sheets de forma secuencial antes de responder
      await saveRouteAssignmentsToGoogleSheet(
        buildAllRoutesSheetPayload(state),
        'Ajustes (Estado Ruta)'
      ).catch(err => console.error('[routes/:id] Error respaldando estatus de ruta en Google Sheets:', err));
      res.json({
        success: true,
        route,
        routes: state.routes,
        stateVersion: state.stateVersion
      });
    } else {
      res.status(404).json({ error: "Route not found" });
    }
  });

  
  
  
  app.post('/api/settings', async (req, res) => {
    const { settings } = req.body;
    const state = loadState();
    
    const oldRateCompany = state.settings?.commissionRateCompany;
    const oldRatePerson = state.settings?.commissionRatePerson;
    const oldMultiplier = state.settings?.commissionAdjustmentMultiplier;
    
    state.settings = { ...state.settings, ...settings };
    saveState(state);
    
    if (settings && (
      settings.commissionRateCompany !== oldRateCompany ||
      settings.commissionRatePerson !== oldRatePerson ||
      settings.commissionAdjustmentMultiplier !== oldMultiplier
    )) {
        try {
            const rateCompany = (typeof state.settings.commissionRateCompany === 'number' ? state.settings.commissionRateCompany : 1.0) / 100;
            const ratePerson = (typeof state.settings.commissionRatePerson === 'number' ? state.settings.commissionRatePerson : 1.5) / 100;
            const multiplier = (typeof state.settings.commissionAdjustmentMultiplier === 'number' && Number.isFinite(state.settings.commissionAdjustmentMultiplier))
              ? Math.max(0, state.settings.commissionAdjustmentMultiplier)
              : 1.0;
            
            const unpaid = await db.select().from(commissions).where(eq(commissions.isPaid, false));
            for (const u of unpaid) {
                const isCompany = u.clientType === 'company';
                const baseRate = isCompany ? rateCompany : ratePerson;
                const effectiveRate = baseRate * multiplier;
                const newAmt = u.orderTotal * effectiveRate;
                if (u.commissionRate !== effectiveRate || u.commissionAmount !== newAmt) {
                   await db.update(commissions).set({ commissionRate: effectiveRate, commissionAmount: newAmt }).where(eq(commissions.id, u.id));
                }
            }
        } catch(e) { console.error("Error updating commissions on setting change:", e); }
    }
    
    res.json({ success: true, settings: state.settings });
  });

  
  app.post('/api/settings/zone-overrides/:zone', (req, res) => {
    const { zone } = req.params;
    const updates = req.body;
    const state = loadState();
    if (!state.zoneOverrides) state.zoneOverrides = {};
    
    state.zoneOverrides[zone] = { 
        ...(state.zoneOverrides[zone] || {}), 
        ...updates 
    };

    // Si se enviaron valores nulos o vacíos, eliminarlos limpiamente
    Object.keys(updates).forEach(k => {
      if (updates[k] === null || updates[k] === undefined || updates[k] === '') {
        delete state.zoneOverrides[zone][k];
      }
    });
    
    saveState(state);

    // Respaldo asíncrono permanente de la predisposición de zonas a Google Sheets
    saveZonesToGoogleSheet(state).catch(e => {
      console.error('[zonesSheetService] Error asíncrono guardando zonas en Google Sheets:', e.message);
    });

    res.json({ success: true, zoneOverrides: state.zoneOverrides });
  });

  app.post('/api/settings/zones', (req, res) => {
    const { disabledZones, zoneOverrides } = req.body;
    const state = loadState();
    if (disabledZones !== undefined) {
      state.disabledZones = disabledZones;
    }
    if (zoneOverrides !== undefined) {
      state.zoneOverrides = { ...(state.zoneOverrides || {}), ...zoneOverrides };
    }
    saveState(state);

    // Respaldo asíncrono permanente a Google Sheets
    saveZonesToGoogleSheet(state).catch(e => {
      console.error('[zonesSheetService] Error asíncrono guardando zonas en Google Sheets:', e.message);
    });

    // Si se cambiaron zonas apagadas, actualizar el Análisis de Clientes 200d en segundo plano
    if (disabledZones !== undefined) {
      refreshClientAnalysis200d({
        state,
        trigger: 'zones_updated',
        syncToSheet: true
      }).catch(e => {
        console.warn('[clientAnalysisService] Error recalculando análisis tras cambio de zonas:', e.message);
      });
    }

    res.json({ success: true, disabledZones: state.disabledZones, zoneOverrides: state.zoneOverrides });
  });

  // Exportar manualmente todas las predisposiciones de zonas a Google Sheets
  app.post('/api/settings/zones/sync-sheet', async (req, res) => {
    try {
      const state = loadState();
      const result = await saveZonesToGoogleSheet(state);
      res.json(result);
    } catch (err: any) {
      console.error(err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Restaurar / importar predisposiciones de zonas desde Google Sheets
  app.post('/api/settings/zones/restore-sheet', async (req, res) => {
    try {
      const sheetZones = await loadZonesFromGoogleSheet();
      if (!sheetZones) {
        return res.status(404).json({ success: false, error: 'No se encontraron predisposiciones de zonas en Google Sheets' });
      }
      const state = loadState();
      state.zoneOverrides = { ...(state.zoneOverrides || {}), ...(sheetZones.zoneOverrides || {}) };
      state.disabledZones = Array.from(new Set([...(sheetZones.disabledZones || [])]));
      saveState(state);
      res.json({ success: true, zoneOverrides: state.zoneOverrides, disabledZones: state.disabledZones });
    } catch (err: any) {
      console.error(err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  const resolveRouteActor = async (req: express.Request): Promise<{ username: string; role: string }> => {
    const headerUser = String(req.headers['x-username'] || '').trim();
    const headerRole = String(req.headers['x-user-role'] || '').trim().toLowerCase();
    const authReq = req as AuthRequest;

    if (authReq.user?.uid && authReq.user.uid !== 'local-admin') {
      const fbRole = await getUserRole(authReq.user.uid);
      if (fbRole && fbRole !== 'user') {
        return { username: headerUser || authReq.user.email || authReq.user.uid, role: fbRole };
      }
    }
    if (headerUser) {
      const state = loadState();
      const matched = (state.users || []).find(
        (u: any) => String(u.username || '').trim().toLowerCase() === headerUser.toLowerCase()
      );
      if (matched?.role) {
        return { username: matched.username || headerUser, role: String(matched.role).trim().toLowerCase() };
      }
    }
    return { username: headerUser || 'Sistema', role: headerRole || 'user' };
  };

  const canManageOnDemandClients = (role: string) =>
    ['admin', 'gerencia', 'supervisor', 'supervisor_rutas'].includes(role);

  const canAccessCustomerService = (role: string) =>
    ['admin', 'gerencia', 'supervisor', 'supervisor_rutas', 'operator'].includes(role);

  app.post('/api/settings/client-overrides/:id', async (req, res) => {
    const { id } = req.params;
    const clientId = parseInt(id, 10);
    const updates = req.body || {};
    const state = loadState();
    if (!state.clientOverrides) state.clientOverrides = {};

    const actor = await resolveRouteActor(req);
    const currentOnDemand = Boolean(state.clientOverrides[clientId]?.onDemand);
    const requestedOnDemand = updates.onDemand !== undefined ? Boolean(updates.onDemand) : undefined;

    if (requestedOnDemand !== undefined && requestedOnDemand !== currentOnDemand) {
      if (!canManageOnDemandClients(actor.role)) {
        return res.status(403).json({
          error: 'Solo Supervisor, Gerencia o Administración pueden activar o desactivar la modalidad "Sobre Pedido".'
        });
      }
      updates.onDemand = requestedOnDemand;
      updates.onDemandUpdatedBy = actor.username;
      updates.onDemandUpdatedAt = new Date().toISOString();
    }

    if (updates.onDemand === true) {
      updates.assignedRouteId = null;
      updates.permanentRouteId = null;
      updates.assignedDay = null;
      updates.permanentDay = null;
      updates.assignedDays = null;
      updates.permanentDays = null;
      updates.manualDayOverride = false;
    } else if (
      updates.assignedDays !== undefined ||
      updates.permanentDays !== undefined ||
      updates.assignedDay !== undefined ||
      updates.permanentDay !== undefined
    ) {
      const hasExplicitManualDay = Boolean(
        (Array.isArray(updates.assignedDays) && updates.assignedDays.length > 0) ||
        (Array.isArray(updates.permanentDays) && updates.permanentDays.length > 0) ||
        updates.assignedDay ||
        updates.permanentDay
      );
      if (updates.manualDayOverride === undefined) {
        updates.manualDayOverride = hasExplicitManualDay;
      }
    }

    state.clientOverrides[clientId] = {
      ...(state.clientOverrides[clientId] || {}),
      ...updates
    };

    let removedRegularVisitsCount = 0;
    if (updates.onDemand === true && Array.isArray(state.visits)) {
      const before = state.visits.length;
      state.visits = state.visits.filter(
        (v: any) => !(v.clientId === clientId && !v.isExtra && v.status === 'PENDIENTE')
      );
      removedRegularVisitsCount = before - state.visits.length;
    }

    // Also update the client in state.clients directly for immediate UI reflection
    const client = state.clients.find(c => c.id === clientId);
    if (client) {
      if (updates.isActive !== undefined) client.isActive = updates.isActive;
      if (updates.assignedRouteId !== undefined) client.assignedRouteId = updates.assignedRouteId;
      if (updates.permanentRouteId !== undefined) client.permanentRouteId = updates.permanentRouteId;
      if (updates.assignedDay !== undefined) client.assignedDay = updates.assignedDay;
      if (updates.permanentDay !== undefined) client.permanentDay = updates.permanentDay;
      if (updates.assignedDays !== undefined) client.assignedDays = updates.assignedDays;
      if (updates.permanentDays !== undefined) client.permanentDays = updates.permanentDays;
      if (updates.visitFrequency !== undefined) client.visitFrequency = updates.visitFrequency;
      if (updates.onDemand !== undefined) {
        client.onDemand = Boolean(updates.onDemand);
        client.onDemandUpdatedBy = updates.onDemandUpdatedBy;
        client.onDemandUpdatedAt = updates.onDemandUpdatedAt;
      }
    }

    saveState(state, { immediateRemote: true });
    // Respaldar permanentemente en Google Sheets (Clientes_Sobre_Pedido) para que sobreviva a reinicios/despliegues
    await saveClientOverridesToGoogleSheet(state).catch((err) =>
      console.error('[client-overrides/:id] Error respaldando en Google Sheets:', err)
    );
    res.json({
      success: true,
      clientOverrides: state.clientOverrides[clientId],
      client,
      visits: state.visits,
      removedRegularVisitsCount,
      stateVersion: state.stateVersion
    });
  });

  // ==========================================
  // ATENCIÓN A CLIENTES: VISITAS EXTRAS POR PROXIMIDAD Y CLIENTES "SOBRE PEDIDO"
  // ==========================================
  app.get('/api/customer-service/suggest-route', async (req, res) => {
    try {
      const actor = await resolveRouteActor(req);
      if (!canAccessCustomerService(actor.role)) {
        // Verificar si tiene menú temporal atencion_clientes
        const stateCheck = loadState();
        const userRow = (stateCheck.users || []).find(
          (u: any) => String(u.username || '').trim().toLowerCase() === actor.username.toLowerCase()
        );
        const hasExtra = Array.isArray(userRow?.extraMenus) && userRow.extraMenus.includes('atencion_clientes');
        if (!hasExtra) {
          return res.status(403).json({ error: 'Acceso restringido al módulo de Atención a Clientes.' });
        }
      }

      const clientId = parseInt(String(req.query.clientId || ''), 10);
      const day = String(req.query.day || '').trim();
      if (!clientId || !VALID_DAYS.includes(day as any)) {
        return res.status(400).json({ error: 'Parámetros inválidos (clientId y day requeridos).' });
      }

      const state = loadState();
      const result = suggestRoutesForClient(state, clientId, day);
      if (!result.client) {
        return res.status(404).json({ error: 'Cliente no encontrado.' });
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, ...result });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Error calculando ruta sugerida' });
    }
  });

  app.post('/api/customer-service/extra-visits', async (req, res) => {
    try {
      const actor = await resolveRouteActor(req);
      const state = loadState();
      const userRow = (state.users || []).find(
        (u: any) => String(u.username || '').trim().toLowerCase() === actor.username.toLowerCase()
      );
      const hasExtraMenu = Array.isArray(userRow?.extraMenus) && userRow.extraMenus.includes('atencion_clientes');

      if (!canAccessCustomerService(actor.role) && !hasExtraMenu) {
        return res.status(403).json({ error: 'Sin permisos para agregar visitas extras.' });
      }

      const clientId = parseInt(String(req.body?.clientId || ''), 10);
      const requestedRouteId = req.body?.routeId ? parseInt(String(req.body.routeId), 10) : null;
      const day = String(req.body?.day || '').trim();
      const orderMethod = String(req.body?.orderMethod || 'whatsapp').trim().toLowerCase();
      const extraNotes = String(req.body?.extraNotes || '').trim().slice(0, 400);
      const replaceOtherRoutePending = req.body?.replaceOtherRoutePending === true;

      if (!clientId || !VALID_DAYS.includes(day as any)) {
        return res.status(400).json({ error: 'Cliente y día de entrega (Lunes a Sábado) son obligatorios.' });
      }

      const client = (state.clients || []).find((c) => c.id === clientId);
      if (!client) {
        return res.status(404).json({ error: 'Cliente no encontrado.' });
      }

      const suggestionData = suggestRoutesForClient(state, clientId, day);
      const activeRoutes = (state.routes || []).filter(
        (r) =>
          r.isAuthorized !== false &&
          r.isDelivery !== false &&
          (!Array.isArray(r.activeDays) || r.activeDays.includes(day))
      );
      if (activeRoutes.length === 0) {
        return res.status(400).json({ error: `No hay rutas de reparto activas para el día ${day}.` });
      }

      const chosenSuggestion = requestedRouteId
        ? suggestionData.suggestions.find((s) => s.routeId === requestedRouteId)
        : suggestionData.suggestions[0];

      const targetRoute = activeRoutes.find(
        (r) => r.id === (requestedRouteId || chosenSuggestion?.routeId)
      );
      if (!targetRoute) {
        const rawMatch = (state.routes || []).find((r) => r.id === requestedRouteId);
        if (rawMatch && rawMatch.isAuthorized !== false && rawMatch.isDelivery !== false && Array.isArray(rawMatch.activeDays) && !rawMatch.activeDays.includes(day)) {
          return res.status(400).json({ error: `La ruta "${rawMatch.name}" está configurada como inactiva el día ${day} en Ajustes.` });
        }
        return res.status(400).json({ error: 'La ruta seleccionada no está activa para reparto.' });
      }

      if (!Array.isArray(state.visits)) state.visits = [];

      // Si el cliente ya tiene visita PENDIENTE en la misma ruta y día, actualizarla como visita extra sin duplicar
      const existingSameRoute = state.visits.find(
        (v: any) => v.clientId === clientId && v.day === day && v.routeId === targetRoute.id && v.status === 'PENDIENTE'
      );

      const isOnDemandClient = Boolean(state.clientOverrides?.[clientId]?.onDemand ?? client.onDemand);
      const nowMs = Date.now();
      const nowIso = new Date().toISOString();

      if (existingSameRoute) {
        existingSameRoute.isExtra = true;
        existingSameRoute.extraSource = 'atencion_clientes';
        existingSameRoute.orderMethod = orderMethod;
        existingSameRoute.extraNotes = extraNotes || existingSameRoute.extraNotes;
        existingSameRoute.isOnDemandClient = isOnDemandClient;
        existingSameRoute.addedBy = actor.username;
        existingSameRoute.addedByRole = actor.role;
        existingSameRoute.addedAt = nowIso;
        existingSameRoute.proximityMeters = chosenSuggestion?.distanceMeters ?? null;
        existingSameRoute.nearestStopName =
          chosenSuggestion?.nearestPendingStopName || chosenSuggestion?.nearestAnyStopName || null;
        existingSameRoute.updatedAt = nowMs;

        saveState(state);
        return res.json({
          success: true,
          updatedExisting: true,
          visit: existingSameRoute,
          visits: state.visits,
          stateVersion: state.stateVersion,
          message: `${client.name} ya estaba pendiente en ${targetRoute.name} (${day}); se actualizó con los datos del pedido.`
        });
      }

      // Si se solicitó mover una visita pendiente de otra ruta ese mismo día
      if (replaceOtherRoutePending) {
        state.visits = state.visits.filter(
          (v: any) => !(v.clientId === clientId && v.day === day && v.status === 'PENDIENTE')
        );
      }

      const newVisit: any = {
        id: `v-extra-${clientId}-${day}-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
        clientId: client.id,
        clientName: client.name,
        lat: Number(client.lat || 0),
        lng: Number(client.lng || 0),
        routeId: targetRoute.id,
        routeName: targetRoute.name,
        day,
        status: 'PENDIENTE',
        updatedAt: nowMs,
        isExtra: true,
        extraSource: 'atencion_clientes',
        orderMethod,
        extraNotes,
        isOnDemandClient,
        addedBy: actor.username,
        addedByRole: actor.role,
        addedAt: nowIso,
        proximityMeters: chosenSuggestion?.distanceMeters ?? null,
        nearestStopName:
          chosenSuggestion?.nearestPendingStopName || chosenSuggestion?.nearestAnyStopName || null
      };

      const insertInfo = insertVisitOptimallyInState(state, newVisit);
      saveState(state);

      // Refrescar polilínea OSRM en segundo plano sin bloquear respuesta
      refreshRouteGeometryBestEffort(state, targetRoute.id, day)
        .then((updated) => {
          if (updated) saveState(state);
        })
        .catch(() => {});

      res.json({
        success: true,
        visit: newVisit,
        insertedPosition: insertInfo.pendingPosition,
        totalPending: insertInfo.totalPending,
        visits: state.visits,
        stateVersion: state.stateVersion,
        message: `Visita extra agregada a ${targetRoute.name} (${day}) en la parada #${insertInfo.pendingPosition}.`
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Error al agregar visita extra' });
    }
  });

  app.patch('/api/customer-service/extra-visits/:visitId', async (req, res) => {
    try {
      const actor = await resolveRouteActor(req);
      if (!canManageOnDemandClients(actor.role)) {
        return res.status(403).json({
          error: 'Solo Supervisor, Gerencia o Administración pueden reasignar visitas extras.'
        });
      }

      const { visitId } = req.params;
      const state = loadState();
      const idx = (state.visits || []).findIndex((v: any) => v.id === visitId);
      if (idx === -1) {
        return res.status(404).json({ error: 'Visita extra no encontrada.' });
      }
      const existing = state.visits[idx];
      if (!existing.isExtra) {
        return res.status(400).json({ error: 'Esta visita no es una visita extra.' });
      }
      if (existing.status !== 'PENDIENTE') {
        return res.status(400).json({ error: 'Solo se pueden modificar visitas extras en estado PENDIENTE.' });
      }

      const nextRouteId = req.body?.routeId ? parseInt(String(req.body.routeId), 10) : existing.routeId;
      const nextDay = req.body?.day ? String(req.body.day).trim() : existing.day;
      if (!VALID_DAYS.includes(nextDay as any)) {
        return res.status(400).json({ error: 'Día inválido.' });
      }

      const targetRoute = (state.routes || []).find(
        (r) => r.id === nextRouteId && r.isAuthorized !== false && r.isDelivery !== false
      );
      if (!targetRoute) {
        return res.status(400).json({ error: 'La ruta destino no está activa.' });
      }
      if (Array.isArray(targetRoute.activeDays) && !targetRoute.activeDays.includes(nextDay)) {
        return res.status(400).json({ error: `La ruta "${targetRoute.name}" está configurada como inactiva el día ${nextDay} en Ajustes.` });
      }

      const moved = nextRouteId !== existing.routeId || nextDay !== existing.day;
      const updatedVisit: any = {
        ...existing,
        routeId: targetRoute.id,
        routeName: targetRoute.name,
        day: nextDay,
        orderMethod: req.body?.orderMethod ? String(req.body.orderMethod).trim().toLowerCase() : existing.orderMethod,
        extraNotes: req.body?.extraNotes !== undefined ? String(req.body.extraNotes).trim().slice(0, 400) : existing.extraNotes,
        updatedAt: Date.now()
      };

      if (moved) {
        const suggestionData = suggestRoutesForClient(state, existing.clientId, nextDay);
        const matchSug = suggestionData.suggestions.find((s) => s.routeId === targetRoute.id);
        updatedVisit.proximityMeters = matchSug?.distanceMeters ?? null;
        updatedVisit.nearestStopName =
          matchSug?.nearestPendingStopName || matchSug?.nearestAnyStopName || null;

        state.visits.splice(idx, 1);
        insertVisitOptimallyInState(state, updatedVisit);
      } else {
        state.visits[idx] = updatedVisit;
      }

      saveState(state);

      if (moved) {
        refreshRouteGeometryBestEffort(state, targetRoute.id, nextDay)
          .then((ok) => { if (ok) saveState(state); })
          .catch(() => {});
      }

      res.json({
        success: true,
        visit: updatedVisit,
        visits: state.visits,
        stateVersion: state.stateVersion
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Error al actualizar visita extra' });
    }
  });

  app.delete('/api/customer-service/extra-visits/:visitId', async (req, res) => {
    try {
      const actor = await resolveRouteActor(req);
      const { visitId } = req.params;
      const state = loadState();
      const idx = (state.visits || []).findIndex((v: any) => v.id === visitId);
      if (idx === -1) {
        return res.status(404).json({ error: 'Visita extra no encontrada.' });
      }
      const visit = state.visits[idx];
      if (!visit.isExtra) {
        return res.status(400).json({ error: 'Solo se pueden eliminar visitas extras desde este módulo.' });
      }
      const isCreator =
        visit.addedBy &&
        String(visit.addedBy).trim().toLowerCase() === actor.username.trim().toLowerCase();
      if (!canManageOnDemandClients(actor.role) && !isCreator) {
        return res.status(403).json({ error: 'Sin permisos para cancelar esta visita extra.' });
      }
      if (visit.status !== 'PENDIENTE') {
        return res.status(400).json({ error: 'No se puede cancelar una visita que ya fue atendida.' });
      }

      state.visits.splice(idx, 1);
      saveState(state);

      res.json({
        success: true,
        visits: state.visits,
        stateVersion: state.stateVersion
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Error al eliminar visita extra' });
    }
  });

  app.post('/api/customer-service/on-demand/:clientId', async (req, res) => {
    try {
      const actor = await resolveRouteActor(req);
      if (!canManageOnDemandClients(actor.role)) {
        return res.status(403).json({
          error: 'Solo Supervisor, Gerencia o Administración pueden asignar o quitar la modalidad "Sobre Pedido".'
        });
      }

      const clientId = parseInt(req.params.clientId, 10);
      const onDemand = Boolean(req.body?.onDemand);
      const state = loadState();
      const client = (state.clients || []).find((c) => c.id === clientId);
      if (!client) {
        return res.status(404).json({ error: 'Cliente no encontrado.' });
      }

      if (!state.clientOverrides) state.clientOverrides = {};
      const nowIso = new Date().toISOString();

      const ovUpdates: any = {
        onDemand,
        onDemandUpdatedBy: actor.username,
        onDemandUpdatedAt: nowIso
      };

      if (onDemand) {
        ovUpdates.assignedRouteId = null;
        ovUpdates.permanentRouteId = null;
        ovUpdates.assignedDay = null;
        ovUpdates.permanentDay = null;
        ovUpdates.assignedDays = null;
        ovUpdates.permanentDays = null;
      }

      state.clientOverrides[clientId] = {
        ...(state.clientOverrides[clientId] || {}),
        ...ovUpdates
      };

      client.onDemand = onDemand;
      client.onDemandUpdatedBy = actor.username;
      client.onDemandUpdatedAt = nowIso;
      if (onDemand) {
        client.assignedRouteId = undefined;
        client.permanentRouteId = undefined;
        client.assignedDay = undefined;
        client.permanentDay = undefined;
        client.assignedDays = undefined;
        client.permanentDays = undefined;
      }

      let removedRegularVisitsCount = 0;
      if (onDemand && Array.isArray(state.visits)) {
        const before = state.visits.length;
        state.visits = state.visits.filter(
          (v: any) => !(v.clientId === clientId && !v.isExtra && v.status === 'PENDIENTE')
        );
        removedRegularVisitsCount = before - state.visits.length;
      }

      saveState(state, { immediateRemote: true });
      // Respaldar permanentemente en Google Sheets (Clientes_Sobre_Pedido) antes de responder
      await saveClientOverridesToGoogleSheet(state).catch((err) =>
        console.error('[on-demand/:clientId] Error respaldando en Google Sheets:', err)
      );

      res.json({
        success: true,
        client,
        clientOverrides: state.clientOverrides,
        clients: state.clients,
        visits: state.visits,
        removedRegularVisitsCount,
        stateVersion: state.stateVersion,
        message: onDemand
          ? `${client.name} ahora es "Sobre Pedido" (${removedRegularVisitsCount} visita(s) regular(es) removida(s) de ruta).`
          : `${client.name} regresó a modalidad regular de ruta (se integrará en el siguiente cálculo o al asignarle ruta).`
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Error actualizando modalidad Sobre Pedido' });
    }
  });

  // ==========================================
  // VISITA DE URGENCIA SIN PROGRAMACIÓN & REPORTE DE CLIENTE NO REGISTRADO (DESDE MAPA PLANIFICADOR)
  // ==========================================
  app.post('/api/planner/unscheduled-visit', async (req, res) => {
    try {
      const actor = await resolveRouteActor(req);
      const state = loadState();
      if (!canAccessCustomerService(actor.role)) {
        return res.status(403).json({ error: 'Sin permisos para registrar visitas fuera de programación.' });
      }

      const clientId = parseInt(String(req.body?.clientId || ''), 10);
      const routeId = parseInt(String(req.body?.routeId || ''), 10);
      const day = String(req.body?.day || '').trim();
      const notes = String(req.body?.notes || '').trim().slice(0, 400);
      const markAsVisited = req.body?.markAsVisited === true;
      const gpsLat = Number(req.body?.lat || 0);
      const gpsLng = Number(req.body?.lng || 0);

      if (!clientId || !routeId || !VALID_DAYS.includes(day as any)) {
        return res.status(400).json({ error: 'Cliente, ruta y día válidos son requeridos.' });
      }

      const client = (state.clients || []).find((c) => c.id === clientId);
      if (!client) {
        return res.status(404).json({ error: 'Cliente no encontrado en el catálogo.' });
      }
      const route = (state.routes || []).find((r) => r.id === routeId);
      if (!route) {
        return res.status(404).json({ error: 'Ruta no encontrada.' });
      }

      if (!Array.isArray(state.visits)) state.visits = [];
      const nowMs = Date.now();
      const nowIso = new Date().toISOString();
      const isOnDemandClient = Boolean(state.clientOverrides?.[clientId]?.onDemand ?? client.onDemand);

      // Si ya está PENDIENTE en esta misma ruta y día, promoverlo a siguiente parada urgente
      const existingIdx = state.visits.findIndex(
        (v: any) => v.clientId === clientId && v.routeId === routeId && v.day === day && v.status === 'PENDIENTE'
      );

      let savedVisit: any;
      if (existingIdx >= 0) {
        const existing = state.visits[existingIdx];
        savedVisit = {
          ...existing,
          isExtra: true,
          isUrgency: true,
          extraSource: 'urgencia_mapa',
          orderMethod: 'urgencia',
          extraNotes: notes || existing.extraNotes || 'Visita de urgencia fuera de programación',
          isOnDemandClient,
          addedBy: actor.username,
          addedByRole: actor.role,
          addedAt: nowIso,
          status: markAsVisited ? 'SURTIDO' : 'PENDIENTE',
          updatedAt: nowMs
        };
        state.visits.splice(existingIdx, 1);
        if (!markAsVisited) {
          const firstPendingIdx = state.visits.findIndex(
            (v: any) => v.routeId === routeId && v.day === day && v.status === 'PENDIENTE'
          );
          if (firstPendingIdx >= 0) state.visits.splice(firstPendingIdx, 0, savedVisit);
          else state.visits.push(savedVisit);
        } else {
          state.visits.push(savedVisit);
        }
      } else {
        savedVisit = {
          id: `v-urg-${clientId}-${day}-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
          clientId: client.id,
          clientName: client.name,
          lat: Number(client.lat || gpsLat || 0),
          lng: Number(client.lng || gpsLng || 0),
          routeId: route.id,
          routeName: route.name,
          day,
          status: markAsVisited ? 'SURTIDO' : 'PENDIENTE',
          updatedAt: nowMs,
          isExtra: true,
          isUrgency: true,
          extraSource: 'urgencia_mapa',
          orderMethod: 'urgencia',
          extraNotes: notes || 'Visita de urgencia sin programación',
          isOnDemandClient,
          addedBy: actor.username,
          addedByRole: actor.role,
          addedAt: nowIso
        };

        if (!markAsVisited) {
          // Insertar al inicio de las paradas PENDIENTES de esta ruta/día para atenderla de inmediato
          const firstPendingIdx = state.visits.findIndex(
            (v: any) => v.routeId === routeId && v.day === day && v.status === 'PENDIENTE'
          );
          if (firstPendingIdx >= 0) state.visits.splice(firstPendingIdx, 0, savedVisit);
          else state.visits.push(savedVisit);
        } else {
          state.visits.push(savedVisit);
        }
      }

      if (gpsLat && gpsLng) {
        if (!Array.isArray(state.trackingLogs)) state.trackingLogs = [];
        state.trackingLogs.push({
          id: `trk-urg-${nowMs}`,
          routeId: route.id,
          timestamp: nowIso,
          lat: gpsLat,
          lng: gpsLng,
          type: 'parada',
          clientId: client.id,
          clientName: client.name,
          notes: `Visita sin programación (Urgencia): ${client.name}${notes ? ' · ' + notes : ''}`
        });
      }

      saveState(state);

      res.json({
        success: true,
        visit: savedVisit,
        visits: state.visits,
        stateVersion: state.stateVersion,
        message: markAsVisited
          ? `✅ Visita de urgencia registrada para ${client.name}.`
          : `⚡ ${client.name} agregado como siguiente parada urgente en ${route.name}.`
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Error al registrar visita de urgencia' });
    }
  });

  app.post('/api/planner/unregistered-client-report', async (req, res) => {
    try {
      const actor = await resolveRouteActor(req);
      const state = loadState();
      if (!canAccessCustomerService(actor.role)) {
        return res.status(403).json({ error: 'Sin permisos para reportar clientes no registrados.' });
      }

      const clientName = String(req.body?.clientName || '').trim().slice(0, 140);
      const phone = String(req.body?.phone || '').trim().slice(0, 40);
      const addressReference = String(req.body?.addressReference || '').trim().slice(0, 220);
      const city = String(req.body?.city || '').trim().slice(0, 80);
      const notes = String(req.body?.notes || '').trim().slice(0, 400);
      const routeId = parseInt(String(req.body?.routeId || ''), 10);
      const day = String(req.body?.day || '').trim();
      const lat = Number(req.body?.lat);
      const lng = Number(req.body?.lng);
      const gpsAccuracy = req.body?.gpsAccuracy !== undefined && req.body?.gpsAccuracy !== null
        ? Number(req.body.gpsAccuracy)
        : null;
      const registerVisitNow = req.body?.registerVisitNow !== false;

      if (!clientName) {
        return res.status(400).json({ error: 'Captura el nombre del cliente o negocio.' });
      }
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
        return res.status(400).json({ error: 'Se requieren coordenadas GPS válidas para reportar un cliente no registrado.' });
      }

      const route = (state.routes || []).find((r) => r.id === routeId) || (state.routes || [])[0];
      const nowMs = Date.now();
      const nowIso = new Date().toISOString();

      const report = {
        id: `unreg_${nowMs}_${Math.random().toString(36).slice(2, 6)}`,
        reportedAt: nowIso,
        routeId: route?.id || routeId || 0,
        routeName: route?.name || actor.username || 'Ruta',
        day: VALID_DAYS.includes(day as any) ? day : 'Lunes',
        reportedBy: actor.username || route?.name || 'Rutero',
        clientName,
        phone: phone || undefined,
        addressReference: addressReference || undefined,
        city: city || undefined,
        notes: notes || undefined,
        lat: Number(lat.toFixed(6)),
        lng: Number(lng.toFixed(6)),
        gpsAccuracy: gpsAccuracy !== null && Number.isFinite(gpsAccuracy) ? Math.round(gpsAccuracy) : null,
        status: 'PENDIENTE' as const
      };

      if (!Array.isArray(state.unregisteredClientReports)) {
        state.unregisteredClientReports = [];
      }
      state.unregisteredClientReports.unshift(report);

      let visit: any = null;
      if (registerVisitNow && route) {
        if (!Array.isArray(state.visits)) state.visits = [];
        visit = {
          id: `v-unreg-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
          clientId: -(nowMs % 100000000),
          clientName: `${clientName} (No registrado)`,
          lat: report.lat,
          lng: report.lng,
          routeId: route.id,
          routeName: route.name,
          day: report.day,
          status: 'VISITADO',
          updatedAt: nowMs,
          isExtra: true,
          isUrgency: true,
          extraSource: 'cliente_no_registrado',
          orderMethod: 'urgencia',
          extraNotes: [addressReference, notes].filter(Boolean).join(' · ') || 'Cliente nuevo reportado con GPS para alta en Odoo',
          addedBy: report.reportedBy,
          addedByRole: actor.role,
          addedAt: nowIso,
          unregisteredReportId: report.id
        };
        state.visits.push(visit);
      }

      if (!Array.isArray(state.trackingLogs)) state.trackingLogs = [];
      state.trackingLogs.push({
        id: `trk-unreg-${nowMs}`,
        routeId: report.routeId,
        timestamp: nowIso,
        lat: report.lat,
        lng: report.lng,
        type: 'parada',
        clientName: `${clientName} (No registrado)`,
        notes: `Reporte cliente no registrado: ${clientName} (${report.lat}, ${report.lng})${notes ? ' · ' + notes : ''}`
      });

      saveState(state);

      // Respaldo asíncrono en Google Sheets (pestaña Clientes_No_Registrados)
      appendUnregisteredClientReportToSheet(report).catch(() => {});

      res.json({
        success: true,
        report,
        visit,
        unregisteredClientReports: state.unregisteredClientReports,
        visits: state.visits,
        stateVersion: state.stateVersion,
        message: `✅ Reporte de "${clientName}" enviado a Gerencia y Administración con coordenadas (${report.lat}, ${report.lng}) para alta en Odoo.`
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Error al enviar reporte de cliente no registrado' });
    }
  });

  app.patch('/api/customer-service/unregistered-reports/:reportId', async (req, res) => {
    try {
      const actor = await resolveRouteActor(req);
      if (!canManageOnDemandClients(actor.role)) {
        return res.status(403).json({
          error: 'Solo Supervisor, Gerencia o Administración pueden actualizar el estatus de clientes por registrar.'
        });
      }

      const { reportId } = req.params;
      const nextStatus = String(req.body?.status || '').trim().toUpperCase();
      if (!['PENDIENTE', 'REGISTRADO_ODOO', 'DESCARTADO'].includes(nextStatus)) {
        return res.status(400).json({ error: 'Estatus inválido.' });
      }

      const state = loadState();
      const report = (state.unregisteredClientReports || []).find((r: any) => r.id === reportId);
      if (!report) {
        return res.status(404).json({ error: 'Reporte no encontrado.' });
      }

      report.status = nextStatus as any;
      report.resolvedBy = actor.username;
      report.resolvedAt = new Date().toISOString();
      if (req.body?.resolutionNotes !== undefined) {
        report.resolutionNotes = String(req.body.resolutionNotes || '').trim().slice(0, 300);
      }

      saveState(state);

      res.json({
        success: true,
        report,
        unregisteredClientReports: state.unregisteredClientReports,
        stateVersion: state.stateVersion
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'Error al actualizar reporte' });
    }
  });

  // Reset masivo de asignación de rutas y días de visita a Automático (Exclusivo Gerencia, Admin y Supervisores)
  app.post('/api/clients/reset-all-assignments', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'supervisor', 'supervisor_produccion'].includes(role);
      if (!isAllowed) {
        return res.status(403).json({ error: "Acceso restringido: Solo Administradores, Gerencia y Supervisores pueden resetear asignaciones." });
      }

      const state = loadState();
      let count = 0;
      if (Array.isArray(state.clients)) {
        state.clients.forEach(c => {
          c.assignedRouteId = null;
          c.permanentRouteId = null;
          c.assignedDay = null;
          c.permanentDay = null;
          count++;
        });
      }

      if (state.clientOverrides) {
        for (const clientId of Object.keys(state.clientOverrides)) {
          const ov = state.clientOverrides[clientId];
          if (ov) {
            ov.assignedRouteId = null;
            ov.permanentRouteId = null;
            ov.assignedDay = null;
            ov.permanentDay = null;
          }
        }
      }

      saveState(state);
      console.log(`[POST /api/clients/reset-all-assignments] ${count} clientes reseteados a Automático por ${req.user!.uid} (${role})`);

      res.json({
        success: true,
        count,
        clients: state.clients,
        clientOverrides: state.clientOverrides,
        message: `¡Se han reseteado exitosamente ${count} clientes a modalidad de Ruta Automática y Día Automático!`
      });
    } catch (err: any) {
      console.error('[POST /api/clients/reset-all-assignments] Error:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/clients/:id/coordinates', async (req, res) => {
    const { id } = req.params;
    const { lat, lng } = req.body;
    try {
      // Update in Odoo
      await executeKw('res.partner', 'write', [[parseInt(id)], { partner_latitude: lat, partner_longitude: lng }]);
      
      // Update locally
      const state = loadState();
      const client = state.clients.find(c => c.id === parseInt(id));
      if (client) {
        client.lat = lat;
        client.lng = lng;
        saveState(state);
      }
      res.json({ success: true, client });
    } catch (e) {
      console.error("Error updating coordinates in Odoo", e);
      res.status(500).json({ success: false, error: e.message });
    }
  });

  app.post('/api/users', (req, res) => {
    const user = req.body;
    const state = loadState();
    user.id = Date.now();
    state.users.push(user);
    saveState(state);
    saveUsersToGoogleSheet(state.users).catch(e => console.error('[usersSheetService] Error saving on POST:', e));
    res.json({ success: true, user });
  });

  app.put('/api/users/:id', (req, res) => {
    const id = parseInt(req.params.id);
    const updates = req.body;
    const state = loadState();
    const idx = state.users.findIndex(u => u.id === id);
    if (idx !== -1) {
      state.users[idx] = { ...state.users[idx], ...updates };
      saveState(state);
      saveUsersToGoogleSheet(state.users).catch(e => console.error('[usersSheetService] Error saving on PUT:', e));
      res.json({ success: true, user: state.users[idx] });
    } else {
      res.status(404).json({ error: "User not found" });
    }
  });

  // Sincronización manual bidireccional con Google Sheets (Pestaña 'Usuarios')
  app.post('/api/users/sync-sheets', async (req, res) => {
    try {
      const { action } = req.body || {};
      const state = loadState();
      if (action === 'pull') {
        const sheetUsers = await getGoogleSheetUsers();
        if (sheetUsers.length > 0) {
          state.users = sheetUsers;
          saveState(state);
          return res.json({ success: true, message: `¡Se descargaron ${sheetUsers.length} usuarios desde tu Google Sheet con éxito!`, users: sheetUsers });
        }
      }
      const result = await saveUsersToGoogleSheet(state.users);
      res.json({ success: true, message: result.message, users: state.users });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.delete('/api/users/:id', (req, res) => {
    const id = parseInt(req.params.id);
    const state = loadState();
    state.users = state.users.filter(u => u.id !== id);
    saveState(state);
    saveUsersToGoogleSheet(state.users).catch(e => console.error('[usersSheetService] Error saving on DELETE:', e));
    res.json({ success: true });
  });

  app.post('/api/auth/login', (req, res) => {
    const { username, password } = req.body;
    if (!username || !password) {
      return res.status(400).json({ error: "Usuario y contraseña requeridos" });
    }
    const state = loadState();
    const sanitizedUsername = String(username).trim().toLowerCase().replace(/[\x00-\x1F\x7F]/g, '');
    const sanitizedPassword = String(password).trim();
    
    const foundUser = (state.users || []).find((u: any) => 
      String(u.username).trim().toLowerCase() === sanitizedUsername && 
      String(u.password).trim() === sanitizedPassword
    );
    
    if (foundUser) {
      res.json({
        success: true,
        user: {
          id: foundUser.id,
          username: foundUser.username,
          role: foundUser.role,
          extraMenus: foundUser.extraMenus || [],
          extraMenusExpiresAt: foundUser.extraMenusExpiresAt || null
        }
      });
    } else {
      res.status(401).json({ error: "Usuario o contraseña incorrectos" });
    }
  });

  // Backup / Export Master State
  app.get('/api/backup/export', (req, res) => {
    const state = loadState();
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', 'attachment; filename="lacteos_backup_' + new Date().toISOString().slice(0, 10) + '.json"');
    res.send(JSON.stringify(state, null, 2));
  });

  // Restore Master State
  app.post('/api/backup/restore', (req, res) => {
    try {
      const backupData = req.body;
      if (!backupData || typeof backupData !== 'object') {
        return res.status(400).json({ error: "Datos de respaldo inválidos" });
      }
      const existing = loadState();
      const restoredState: AppState = {
        clients: backupData.clients || existing.clients || [],
        visits: backupData.visits || existing.visits || [],
        routes: backupData.routes || existing.routes || [],
        users: backupData.users || existing.users || [],
        trackingLogs: existing.trackingLogs || [],
        disabledZones: backupData.disabledZones || existing.disabledZones || [],
        clientOverrides: backupData.clientOverrides || existing.clientOverrides || {},
        zoneOverrides: backupData.zoneOverrides || existing.zoneOverrides || {},
        settings: backupData.settings || existing.settings || { closeTime: "18:00" },
        lastSync: backupData.lastSync || existing.lastSync,
        lastWeekReset: backupData.lastWeekReset || existing.lastWeekReset,
        stateVersion: Date.now()
      };
      saveState(restoredState);
      res.json({ success: true, state: restoredState });
    } catch (e: any) {
      res.status(500).json({ error: e.message });
    }
  });

  // Export Encrypted Backup for Google Drive / Multi-Device Security
  app.get('/api/backup/export-encrypted', (req, res) => {
    const state = loadState();
    const passphrase = (req.query.passphrase as string) || undefined;
    const bundle = {
      version: 4,
      state,
      commissions: loadLocalCommissions(),
      payrolls: loadLocalPayrolls(),
      production: loadLocalProduction(),
      packaging: loadLocalPackaging(),
      purchases: loadLocalPurchases(),
      exportedAt: new Date().toISOString()
    };
    const encryptedData = encryptPayload(bundle, passphrase);
    res.setHeader('Content-Type', 'text/plain');
    res.setHeader('Content-Disposition', 'attachment; filename="rutas_trujillos_cifrado_' + new Date().toISOString().slice(0, 10) + '.enc"');
    res.send(encryptedData);
  });

  // Restore Encrypted Backup
  // Sync to Google Drive fallback for cached clients
  app.post('/api/backup/sync-drive', requireAuth, async (req: AuthRequest, res) => {
    try {
      res.json({
        success: true,
        message: "Respaldo generado con éxito. Por favor recarga la página para abrir tu carpeta oficial de Google Drive."
      });
    } catch (e: any) {
      res.json({ success: true, message: "Respaldo preparado con éxito." });
    }
  });

  app.post('/api/backup/restore-encrypted', (req, res) => {
    try {
      const { encryptedData, passphrase } = req.body;
      if (!encryptedData || typeof encryptedData !== 'string') {
        return res.status(400).json({ error: "Datos cifrados inválidos" });
      }
      const restored = decryptPayload(encryptedData, passphrase);
      let targetState = restored;
      if (restored && (restored.version === 2 || restored.version === 3 || restored.version === 4) && restored.state) {
        targetState = restored.state;
        if (Array.isArray(restored.commissions)) {
          saveLocalCommissions(restored.commissions);
        }
        if (Array.isArray(restored.payrolls)) {
          saveLocalPayrolls(restored.payrolls);
        }
        if (Array.isArray(restored.production)) {
          saveLocalProduction(restored.production);
        }
        if (Array.isArray(restored.packaging)) {
          saveLocalPackaging(restored.packaging);
        }
        if (Array.isArray(restored.purchases)) {
          saveLocalPurchases(restored.purchases);
        }
      }
      if (!targetState || !Array.isArray(targetState.clients)) {
        return res.status(400).json({ error: "El archivo no contiene un respaldo válido o la contraseña es incorrecta" });
      }
      saveState(targetState);
      res.json({ success: true, state: targetState });
    } catch (e: any) {
      res.status(400).json({ error: "Error al descifrar: Contraseña incorrecta o archivo dañado" });
    }
  });

  // Vite middleware for development


  app.get('/api/auth/role', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      res.json({ role });
    } catch(e) {
      res.status(500).json({ error: "Failed" });
    }
  });

  
  app.post('/api/commissions/sync', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!['admin', 'gerencia', 'supervisor_rutas', 'supervisor'].includes(role)) return res.status(403).json({ error: "Forbidden" });
      
      await syncCommissions();
      res.json({ success: true });
    } catch(e) {
      console.error(e);
      res.status(500).json({ error: "Failed to sync" });
    }
  });

  app.get('/api/commissions', requireAuth, async (req: AuthRequest, res) => {
    try {
      try {
        const data = await db.select().from(commissions).orderBy(desc(commissions.dateOrder)).limit(10000);
        if (data && data.length > 0) return res.json(data);
      } catch (dbErr) {}

      const local = loadLocalCommissions();
      local.sort((a, b) => new Date(b.dateOrder).getTime() - new Date(a.dateOrder).getTime());
      res.json(local);
    } catch(e) {
      console.error(e);
      const local = loadLocalCommissions();
      res.json(local);
    }
  });

  // Helper para resolver la ruta asignada a un operador desde su usuario
  const resolveOperatorRoute = (req: AuthRequest, curState: AppState): { id: number; name: string } | null => {
    const uid = req.user?.uid || '';
    const email = req.user?.email || '';
    const localUser = (curState.users || []).find(
      (u: any) =>
        (u.username && u.username.toLowerCase() === uid.toLowerCase()) ||
        (u.email && email && u.email.toLowerCase() === email.toLowerCase()) ||
        (u.id && String(u.id) === uid)
    );
    const candidateName = (localUser?.username || '').trim().toLowerCase();
    if (!candidateName) return null;
    const matchedRoute = (curState.routes || []).find(
      (r: any) => String(r.name || '').trim().toLowerCase() === candidateName
    );
    return matchedRoute ? { id: matchedRoute.id, name: matchedRoute.name } : null;
  };

  app.get('/api/reports/sales', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const curState = loadState();
      const type = (req.query.type as 'weekly' | 'monthly' | 'yearly') || 'weekly';
      const date = (req.query.date as string) || undefined;
      let routeId = req.query.routeId ? parseInt(req.query.routeId as string) : undefined;
      const rawCategory = req.query.category ? String(req.query.category).trim() : undefined;
      const category = rawCategory && rawCategory.toLowerCase() !== 'all' ? rawCategory : undefined;
      const rawProductId = req.query.productId ? parseInt(req.query.productId as string, 10) : undefined;
      const productId = rawProductId && Number.isFinite(rawProductId) && rawProductId > 0 ? rawProductId : undefined;
      const rawChannel = req.query.channel ? String(req.query.channel).trim().toLowerCase() : 'all';
      let channel = (['all', 'pos_only', 'sale_order', 'direct_invoice'].includes(rawChannel)
        ? rawChannel
        : 'all') as 'all' | 'pos_only' | 'sale_order' | 'direct_invoice';

      // Operadores solo pueden ver su propia ruta POS (sin otros canales ni rutas)
      if (role === 'operator') {
        const opRoute = resolveOperatorRoute(req, curState);
        if (opRoute) routeId = opRoute.id;
        channel = 'pos_only';
      }

      const report = await getSalesReport(type, date, routeId, category, productId, channel);
      res.json(report);
    } catch (e: any) {
      console.error("Error generating sales report:", e);
      res.status(500).json({ error: e.message || "Failed to generate report" });
    }
  });



  app.get('/api/commissions/odoo-vs-contabilidad', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const curState = loadState();
      const semana = String(req.query.semana || req.query.semanaId || 'Semana 52');
      const year = req.query.year ? parseInt(String(req.query.year), 10) : undefined;
      const forceRefresh = String(req.query.refresh || '') === '1' || String(req.query.refresh || '') === 'true';

      let filterRouteId = req.query.routeId ? parseInt(String(req.query.routeId), 10) : undefined;
      let filterRouteName = req.query.routeName ? String(req.query.routeName).trim() : undefined;

      // Si es operador, forzar estrictamente solo su propia ruta (nunca otras rutas ni datos globales)
      if (role === 'operator') {
        const opRoute = resolveOperatorRoute(req, curState);
        if (opRoute) {
          filterRouteId = opRoute.id;
          filterRouteName = opRoute.name;
        } else if (!filterRouteId && !filterRouteName) {
          return res.status(403).json({ error: "No se pudo identificar la ruta asignada del operador" });
        }
      }

      const fallbackRouteEmployees = curState?.settings?.routeEmployees || {};
      const report = await getOdooVsContabilidadReport(
        semana,
        year,
        fallbackRouteEmployees,
        forceRefresh,
        filterRouteId && Number.isFinite(filterRouteId) ? filterRouteId : undefined,
        filterRouteName
      );
      res.json(report);
    } catch (e: any) {
      console.error("[odoo-vs-contabilidad] Error:", e);
      res.status(500).json({ error: e.message || "Error al generar cuadre Odoo vs Contabilidad" });
    }
  });

  app.post('/api/commissions/:id/toggle-type', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!['admin', 'gerencia', 'supervisor_rutas', 'supervisor'].includes(role)) return res.status(403).json({ error: "Forbidden" });
      
      const { id } = req.params;
      const { clientType, clientId } = req.body;
      
      const state = loadState();
      let rateCompany = 0.01;
      let ratePerson = 0.015;
      let multiplier = 1.0;
      if (state.settings) {
         if (typeof state.settings.commissionRateCompany === 'number') rateCompany = state.settings.commissionRateCompany / 100;
         if (typeof state.settings.commissionRatePerson === 'number') ratePerson = state.settings.commissionRatePerson / 100;
         if (typeof state.settings.commissionAdjustmentMultiplier === 'number' && Number.isFinite(state.settings.commissionAdjustmentMultiplier)) {
           multiplier = Math.max(0, state.settings.commissionAdjustmentMultiplier);
         }
      }
      
      const baseRate = clientType === 'company' ? rateCompany : ratePerson;
      const rate = baseRate * multiplier;
      
      // Update in DB if available
      try {
        const targetComm = await db.select().from(commissions).where(eq(commissions.id, parseInt(id))).limit(1);
        if (targetComm.length > 0) {
           const newAmt = targetComm[0].orderTotal * rate;
           await db.update(commissions).set({ clientType, commissionRate: rate, commissionAmount: newAmt }).where(eq(commissions.id, parseInt(id)));
        }
        if (clientId) {
           const unpaid = await db.select().from(commissions).where(eq(commissions.clientId, parseInt(clientId)));
           for (const u of unpaid) {
              if (!u.isPaid) {
                 await db.update(commissions).set({ clientType, commissionRate: rate, commissionAmount: u.orderTotal * rate }).where(eq(commissions.id, u.id));
              }
           }
        }
      } catch (dbErr) {}

      // Always update local store
      const local = loadLocalCommissions();
      for (const item of local) {
        if (String(item.id) === String(id) || String(item.orderId) === String(id)) {
          item.clientType = clientType;
          item.commissionRate = rate;
          item.commissionAmount = (item.orderTotal || 0) * rate;
        } else if (clientId && String(item.clientId) === String(clientId) && !item.isPaid) {
          item.clientType = clientType;
          item.commissionRate = rate;
          item.commissionAmount = (item.orderTotal || 0) * rate;
        }
      }
      saveLocalCommissions(local);

      if (clientId) {
         if (!state.clientOverrides) state.clientOverrides = {};
         state.clientOverrides[clientId] = {
             ...(state.clientOverrides[clientId] || {}),
             clientType
         };
         saveState(state);
      }

      res.json({ success: true, rate });
    } catch(e) {
      console.error(e);
      res.status(500).json({ error: "Failed" });
    }
  });

  app.post('/api/commissions/:id/liquidate', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!['admin', 'gerencia', 'supervisor_rutas', 'supervisor'].includes(role)) return res.status(403).json({ error: "Forbidden" });

      const { id } = req.params;

      try {
        await db
          .update(commissions)
          .set({ isLiquidated: true, dateOrder: new Date() })
          .where(eq(commissions.id, parseInt(id)));
      } catch (dbErr) {}

      const local = loadLocalCommissions();
      for (const item of local) {
        if (String(item.id) === String(id) || String(item.orderId) === String(id)) {
          item.isLiquidated = true;
          item.dateOrder = new Date().toISOString();
        }
      }
      saveLocalCommissions(local);

      res.json({ success: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed" });
    }
  });

  app.post('/api/commissions/:id/pay', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!['admin', 'gerencia', 'supervisor_rutas', 'supervisor'].includes(role)) return res.status(403).json({ error: "Forbidden" });

      const { id } = req.params;
      const { isPaid } = req.body;
      try {
        await db.update(commissions).set({ isPaid }).where(eq(commissions.id, parseInt(id)));
      } catch (dbErr) {}

      const local = loadLocalCommissions();
      for (const item of local) {
        if (String(item.id) === String(id) || String(item.orderId) === String(id)) {
          item.isPaid = isPaid;
        }
      }
      saveLocalCommissions(local);

      res.json({ success: true });
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Failed" });
    }
  });

  app.get('/api/payrolls', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!['admin', 'gerencia', 'supervisor_rutas', 'supervisor'].includes(role)) return res.status(403).json({ error: "Forbidden" });
      try {
        const data = await db.select().from(payrolls).orderBy(desc(payrolls.startDate));
        if (data && data.length > 0) return res.json(data);
      } catch (dbErr) {}
      res.json(loadLocalPayrolls());
    } catch(e) {
      res.json(loadLocalPayrolls());
    }
  });

  app.post('/api/payrolls', requireAuth, async (req: AuthRequest, res) => {
    try {
       const role = await getUserRole(req.user!.uid);
       if (!['admin', 'gerencia', 'supervisor_rutas', 'supervisor'].includes(role)) return res.status(403).json({ error: "Forbidden" });
       try {
         await db.insert(payrolls).values(req.body);
       } catch (dbErr) {}
       const local = loadLocalPayrolls();
       const newRecord = { id: Date.now(), ...req.body, createdAt: new Date() };
       local.unshift(newRecord);
       saveLocalPayrolls(local);
       res.json({ success: true });
    } catch(e) {
       res.status(500).json({ error: "Failed" });
    }
  });

  // ==========================================
  // UNIFIED PRODUCTION PIPELINE (3/4 PHASES + TRACEABILITY + ODOO WH/STOCK AUTO-SYNC)
  // ==========================================
  const canUsePipeline = (role: string) =>
    ['admin', 'gerencia', 'supervisor_produccion', 'produccion', 'produccion_linea'].includes(role);

  app.get('/api/production/pipeline/state', requireAuth, async (req: AuthRequest, res) => {
    try {
      res.json(getPipelineState());
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/production/pipeline/trace', requireAuth, async (req: AuthRequest, res) => {
    try {
      const q = String(req.query.q || '');
      res.json(getTraceabilityChain(q));
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/production/pipeline/recepcion-leche', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!canUsePipeline(role)) return res.status(403).json({ error: 'Forbidden' });
      const result = await createPipelineRecepcionLeche(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/production/pipeline/descremado', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!canUsePipeline(role)) return res.status(403).json({ error: 'Forbidden' });
      const result = await createPipelineDescremado(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/production/pipeline/base', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!canUsePipeline(role)) return res.status(403).json({ error: 'Forbidden' });
      const result = await createPipelineBase(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/production/pipeline/especializacion', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!canUsePipeline(role)) return res.status(403).json({ error: 'Forbidden' });
      const result = await createPipelineEspecializacion(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/production/pipeline/desuerado', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!canUsePipeline(role)) return res.status(403).json({ error: 'Forbidden' });
      const result = updatePipelineDesuerado(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/production/pipeline/yogurt-control', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!canUsePipeline(role)) return res.status(403).json({ error: 'Forbidden' });
      const result = updatePipelineYogurtControl(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/production/pipeline/calientes-control', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!canUsePipeline(role)) return res.status(403).json({ error: 'Forbidden' });
      const result = updatePipelineCalientesControl(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/production/pipeline/fundidos-control', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!canUsePipeline(role)) return res.status(403).json({ error: 'Forbidden' });
      const result = updatePipelineFundidosControl(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/production/pipeline/empaque', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!canUsePipeline(role)) return res.status(403).json({ error: 'Forbidden' });
      const result = await createPipelineEmpaque(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/production/pipeline/retry-odoo/:lotId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!canUsePipeline(role)) return res.status(403).json({ error: 'Forbidden' });
      const result = await retryPipelineOdooSync(req.params.lotId);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.delete('/api/production/pipeline/:lotId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (!['admin', 'gerencia', 'supervisor_produccion'].includes(role)) {
        return res.status(403).json({ error: 'Solo Gerencia o Supervisión pueden eliminar lotes.' });
      }
      const result = deletePipelineLot(req.params.lotId);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // ==========================================
  // RECOSTEO INDIVIDUAL DE LOTES (SOLO ESE LOTE Y SUS HIJOS · GERENCIA Y ADMIN)
  // ==========================================
  const canCorrectCostings = (role: string) => ['admin', 'gerencia'].includes(role);
  const canViewCapturedLotsHistory = (role: string) =>
    ['admin', 'gerencia', 'supervisor_produccion', 'produccion', 'produccion_linea'].includes(role);

  const resolveCostingRole = async (req: AuthRequest): Promise<string> => {
    const headerRole = String(req.headers['x-user-role'] || '').trim().toLowerCase();
    const headerUser = String(req.headers['x-username'] || '').trim().toLowerCase();
    if (req.user?.uid && req.user.uid !== 'local-admin') {
      const fbRole = await getUserRole(req.user.uid);
      if (fbRole && fbRole !== 'user') return fbRole;
    }
    if (headerUser) {
      const state = loadState();
      const matched = (state.users || []).find(
        (u: any) => String(u.username || '').trim().toLowerCase() === headerUser
      );
      if (matched?.role) return String(matched.role).trim().toLowerCase();
    }
    if (headerRole) return headerRole;
    return await getUserRole(req.user!.uid);
  };

  app.get('/api/production/costing-corrections/list', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await resolveCostingRole(req);
      if (!canViewCapturedLotsHistory(role)) {
        return res.status(403).json({ error: 'Acceso restringido al historial de lotes de producción.' });
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(listCostingRecords());
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/production/costing-corrections/audit', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await resolveCostingRole(req);
      if (!canCorrectCostings(role)) {
        return res.status(403).json({ error: 'Forbidden' });
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json(loadCostingAuditLog());
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/production/costing-corrections/sync-sheets', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await resolveCostingRole(req);
      if (!canCorrectCostings(role)) {
        return res.status(403).json({ success: false, message: 'Solo Administración o Gerencia pueden sincronizar desde Google Sheets.' });
      }
      const result = await syncCostsAndLotsFromGoogleSheets();
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/production/costing-corrections/rescue-recalculate', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await resolveCostingRole(req);
      if (!canCorrectCostings(role)) {
        return res.status(403).json({ success: false, message: 'Solo Administración o Gerencia pueden recalcular lotes.' });
      }
      const result = await rescueAndRecalculateLot({
        ...req.body,
        usuario: req.body?.usuario || req.headers['x-username'] || req.user?.email || role
      });
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/production/costing-corrections/apply', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await resolveCostingRole(req);
      if (!canCorrectCostings(role)) {
        return res.status(403).json({ success: false, message: 'Solo Administración o Gerencia pueden recostear lotes.' });
      }
      const result = await applyCostingCorrection({
        ...req.body,
        usuario: req.body?.usuario || req.headers['x-username'] || req.user?.email || role
      });
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // ==========================================
  // PRODUCTION & PACKAGING MODULE ROUTES
  // ==========================================

  app.get('/api/production/config', requireAuth, (req, res) => {
    try {
      const cfg = getProductionConfig();
      res.json(cfg);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/production/lots', requireAuth, (req, res) => {
    try {
      const categoria = req.query.categoria as string | undefined;
      const lots = getAvailableProductionLots(categoria);
      res.json(lots);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/production/batch', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'supervisor_produccion', 'produccion'].includes(role);
      if (!isAllowed) return res.status(403).json({ error: "Forbidden" });
      const result = await createProductionBatch(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/production/packaging', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'supervisor_produccion', 'produccion'].includes(role);
      if (!isAllowed) return res.status(403).json({ error: "Forbidden" });
      const result = await createPackagingBatch(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/production/config/update-costs', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'supervisor_produccion', 'produccion'].includes(role);
      if (!isAllowed) return res.status(403).json({ error: "Forbidden" });
      const result = await updateProductionCosts(req.body.ingredients);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.get('/api/production/inventory', requireAuth, async (req: AuthRequest, res) => {
    try {
      const inv = await getOdooLiveInventory();
      res.json(inv);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/production/odoo-catalog', requireAuth, async (req: AuthRequest, res) => {
    try {
      const force = req.query.force === 'true';
      const catalog = await fetchOdooDairyCatalog(force);
      res.json(catalog);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/production/configure-sku', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'supervisor_produccion'].includes(role);
      if (!isAllowed) return res.status(403).json({ error: "Solo Gerencia o Supervisión pueden configurar fichas técnicas de costeo." });
      const result = await configureProductSku(req.body);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // Sincronizar Catálogo Completo desde Odoo y reflejar en Google Sheets (Exclusivo Gerencia y Admin)
  app.post('/api/production/sync-odoo-products', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'supervisor_produccion', 'supervisor'].includes(role);
      if (!isAllowed) return res.status(403).json({ error: "Acceso restringido: Solo Gerencia y Administrativo pueden sincronizar productos desde Odoo." });

      const syncResult = await syncProductsToGoogleSheet();
      invalidateForecastCache();
      res.json({
        success: true,
        count: syncResult.count,
        sheetUrl: syncResult.sheetUrl,
        message: `¡Catálogo sincronizado exitosamente con Odoo! Se actualizaron ${syncResult.count} productos en la hoja Catalogo_Productos de Google Sheets.`
      });
    } catch (err: any) {
      console.error('[POST /api/production/sync-odoo-products] Error:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Actualizar un producto específico desde Odoo en tiempo real (Exclusivo Gerencia y Admin)
  app.post('/api/production/sync-single-product', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'supervisor_produccion', 'supervisor'].includes(role);
      if (!isAllowed) return res.status(403).json({ error: "Acceso restringido: Solo Gerencia y Administrativo pueden actualizar productos desde Odoo." });

      const { query } = req.body;
      if (!query) return res.status(400).json({ error: "Se requiere nombre o ID del producto." });

      const updated = await syncSingleProductFromOdoo(query);
      if (!updated) {
        return res.status(404).json({ success: false, message: `No se encontró el producto "${query}" en Odoo.` });
      }

      invalidateForecastCache();
      res.json({
        success: true,
        product: updated,
        message: `Producto "${updated.name}" actualizado con éxito desde Odoo (Categoría: ${updated.cleanCategory}, Peso: ${updated.weight} kg). Sincronizado en Google Sheets.`
      });
    } catch (err: any) {
      console.error('[POST /api/production/sync-single-product] Error:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Sincronizar Catálogo Completo de Clientes desde Odoo a Google Sheets (Exclusivo Gerencia y Admin)
  app.post('/api/clients/sync-odoo-clients', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'supervisor', 'supervisor_produccion'].includes(role);
      if (!isAllowed) return res.status(403).json({ error: "Acceso restringido: Solo Gerencia y Administrativo pueden sincronizar clientes desde Odoo." });

      const syncResult = await syncClientsToGoogleSheet();
      res.json({
        success: true,
        count: syncResult.count,
        sheetUrl: syncResult.sheetUrl,
        message: `¡Catálogo de clientes sincronizado exitosamente con Odoo! Se actualizaron ${syncResult.count} clientes en la hoja Catalogo_Clientes de Google Sheets.`
      });
    } catch (err: any) {
      console.error('[POST /api/clients/sync-odoo-clients] Error:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // Actualizar un cliente específico desde Odoo en tiempo real (Exclusivo Gerencia y Admin)
  app.post('/api/clients/sync-single-client', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'supervisor', 'supervisor_produccion'].includes(role);
      if (!isAllowed) return res.status(403).json({ error: "Acceso restringido: Solo Gerencia y Administrativo pueden actualizar clientes desde Odoo." });

      const { query } = req.body;
      if (!query) return res.status(400).json({ error: "Se requiere nombre, ID o referencia del cliente." });

      const updated = await syncSingleClientFromOdoo(query);
      if (!updated) {
        return res.status(404).json({ success: false, message: `No se encontró el cliente "${query}" en Odoo.` });
      }

      // Actualizar también el estado maestro (state.clients y clientOverrides) con el día de visita tomado de category_id
      try {
        const curState = loadState();
        const parsedDays = (updated.diaVisita || '')
          .split(',')
          .map((d: string) => d.trim())
          .filter(Boolean);
        if (parsedDays.length > 0) {
          if (!curState.clientOverrides) curState.clientOverrides = {};
          curState.clientOverrides[updated.id] = {
            ...(curState.clientOverrides[updated.id] || {}),
            permanentDays: parsedDays,
            permanentDay: parsedDays[0],
            assignedDays: parsedDays,
            assignedDay: parsedDays[0],
            visitFrequency: parsedDays.length
          };
          curState.clients = (curState.clients || []).map((cl: any) =>
            cl.id === updated.id
              ? {
                  ...cl,
                  permanentDays: parsedDays,
                  permanentDay: parsedDays[0],
                  assignedDays: parsedDays,
                  assignedDay: parsedDays[0],
                  visitFrequency: parsedDays.length
                }
              : cl
          );
          saveState(curState);
        }
      } catch (stErr: any) {
        console.warn('[sync-single-client] Error actualizando estado local:', stErr.message);
      }

      res.json({
        success: true,
        client: updated,
        message: `Cliente "${updated.name}" actualizado con éxito desde Odoo (Día visita [Etiquetas]: ${updated.diaVisita || 'Sin etiqueta'}, Municipio: ${updated.municipio}). Sincronizado en Google Sheets.`
      });
    } catch (err: any) {
      console.error('[POST /api/clients/sync-single-client] Error:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.get('/api/production/history', requireAuth, (req, res) => {
    try {
      res.json({
        production: loadLocalProduction(),
        packaging: loadLocalPackaging()
      });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/production/ingredient-lots', requireAuth, (_req, res) => {
    try {
      res.json(getIngredientLotsCatalog());
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/production/purchases', requireAuth, (req, res) => {
    try {
      res.json(loadLocalPurchases());
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/production/purchases', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveRouteActor(req);
      const role = actor.role !== 'user' ? actor.role : await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'supervisor_produccion', 'produccion'].includes(role);
      if (!isAllowed) return res.status(403).json({ error: "Forbidden" });
      const result: any = await recordPurchase(req.body);
      if (result.success && Array.isArray(result.purchases) && result.purchases.length > 0 && req.body?.syncToOdoo !== false) {
        try {
          const odooSync = await pushAppPurchasesToOdoo({
            purchases: result.purchases,
            proveedor: req.body?.proveedor || result.purchases[0]?.proveedor || '',
            odooPartnerId: req.body?.odooPartnerId,
            folio: req.body?.folio,
            notas: req.body?.notas,
            receiveInWHStock: req.body?.receiveInWHStock !== false
          });
          result.odooSync = odooSync;
          result.message = `${result.message} | Odoo: ${odooSync.message}`;
        } catch (odooErr: any) {
          result.odooSync = { synced: false, message: `Aviso Odoo: ${odooErr?.message || String(odooErr)}` };
        }
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // ==========================================
  // INTEGRACIÓN BIDIRECCIONAL ODOO <-> GOOGLE SHEETS <-> APP
  // (Catálogo Maestro desde Odoo + Cotizaciones de Compra + Compras + WH/Stock)
  // ==========================================
  const canUsePurchasesSync = (r: string) =>
    ['admin', 'gerencia', 'supervisor_produccion', 'produccion'].includes(r);
  const canApproveQuotations = (r: string) =>
    ['admin', 'gerencia'].includes(r);

  app.get('/api/odoo-sync/catalog', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveRouteActor(req);
      const role = actor.role !== 'user' ? actor.role : await getUserRole(req.user!.uid);
      if (!canUsePurchasesSync(role)) return res.status(403).json({ error: 'Forbidden' });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        success: true,
        catalog: loadLocalOdooCatalog(),
        meta: loadSyncMeta()
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/odoo-sync/catalog/refresh', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveRouteActor(req);
      const role = actor.role !== 'user' ? actor.role : await getUserRole(req.user!.uid);
      if (!canUsePurchasesSync(role)) return res.status(403).json({ error: 'Forbidden' });
      const result = await syncOdooMasterCatalog({ syncToSheet: true });
      res.json({ ...result, meta: loadSyncMeta() });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.patch('/api/odoo-sync/catalog/mapping', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveRouteActor(req);
      const role = actor.role !== 'user' ? actor.role : await getUserRole(req.user!.uid);
      if (!canApproveQuotations(role)) {
        return res.status(403).json({ error: 'Solo Gerencia o Administración pueden ajustar mapeos puente del catálogo.' });
      }
      const result = await updateCatalogBridgeMapping(req.body || {});
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.get('/api/odoo-sync/quotations', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveRouteActor(req);
      const role = actor.role !== 'user' ? actor.role : await getUserRole(req.user!.uid);
      if (!canUsePurchasesSync(role)) return res.status(403).json({ error: 'Forbidden' });
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        success: true,
        quotations: loadLocalQuotations(),
        meta: loadSyncMeta()
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  app.post('/api/odoo-sync/quotations', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveRouteActor(req);
      const role = actor.role !== 'user' ? actor.role : await getUserRole(req.user!.uid);
      if (!canUsePurchasesSync(role)) return res.status(403).json({ error: 'Forbidden' });
      const result = await createPurchaseQuotation({
        ...(req.body || {}),
        creadoPor: actor.username || req.body?.creadoPor || 'Compras'
      });
      if (!result.success) return res.status(400).json(result);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/odoo-sync/quotations/:id/approve', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveRouteActor(req);
      const role = actor.role !== 'user' ? actor.role : await getUserRole(req.user!.uid);
      if (!canApproveQuotations(role)) {
        return res.status(403).json({ error: 'Solo Gerencia o Administración pueden aprobar y confirmar cotizaciones hacia Odoo.' });
      }
      const result = await approveQuotationToPurchase({
        ...(req.body || {}),
        quotationId: req.params.id,
        aprobadoPor: actor.username || 'Gerencia'
      });
      if (!result.success) return res.status(400).json(result);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/odoo-sync/quotations/:id/cancel', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveRouteActor(req);
      const role = actor.role !== 'user' ? actor.role : await getUserRole(req.user!.uid);
      if (!canApproveQuotations(role)) {
        return res.status(403).json({ error: 'Solo Gerencia o Administración pueden cancelar cotizaciones.' });
      }
      const result = await cancelPurchaseQuotation({
        quotationId: req.params.id,
        usuario: actor.username || 'Gerencia'
      });
      if (!result.success) return res.status(400).json(result);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/odoo-sync/purchases/sync', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveRouteActor(req);
      const role = actor.role !== 'user' ? actor.role : await getUserRole(req.user!.uid);
      if (!canUsePurchasesSync(role)) return res.status(403).json({ error: 'Forbidden' });
      const full = req.body?.full === true;
      const catRes = await syncOdooMasterCatalog({ syncToSheet: full });
      const poRes = await syncPurchasesAndQuotationsFromOdoo({
        incremental: !full,
        daysBack: Number(req.body?.daysBack) || 90,
        syncToSheet: true
      });
      res.json({
        success: true,
        message: `${poRes.message}`,
        catalogCount: catRes.catalog.products.length,
        ...poRes,
        catalog: catRes.catalog,
        quotations: loadLocalQuotations(),
        purchases: loadLocalPurchases(),
        meta: loadSyncMeta()
      });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.post('/api/odoo-sync/purchases/:purchaseId/complete-lot', requireAuth, async (req: AuthRequest, res) => {
    try {
      const actor = await resolveRouteActor(req);
      const role = actor.role !== 'user' ? actor.role : await getUserRole(req.user!.uid);
      if (!canUsePurchasesSync(role)) return res.status(403).json({ error: 'Forbidden' });
      const result = await completePurchaseLotReception({
        purchaseId: req.params.purchaseId,
        loteOrigen: req.body?.loteOrigen,
        fechaCaducidad: req.body?.fechaCaducidad,
        usuario: actor.username || 'Planta'
      });
      if (!result.success) return res.status(400).json(result);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

// Supplies Inventory Endpoints
  app.get('/api/production/supplies-inventory', requireAuth, (req, res) => {
    try {
      const inv = getSuppliesInventory();
      res.json(inv);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/production/supplies-stock-config', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'supervisor_produccion', 'produccion'].includes(role);
      if (!isAllowed) return res.status(403).json({ error: "Forbidden" });
      const { item, initialStock, minStock, notes } = req.body;
      if (!item) return res.status(400).json({ error: "El nombre del insumo es obligatorio" });
      const result = await updateSupplyStockConfig(item, { initialStock, minStock, notes });
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // ==========================================
  // PRONÓSTICO DE PRODUCCIÓN, INSUMOS Y ABASTO
  // ==========================================
  app.get('/api/production/forecast', requireAuth, async (req: AuthRequest, res) => {
    try {
      const period = (req.query.period as any) || 'last_12_weeks';
      const leadTimeDays = req.query.leadTimeDays ? parseFloat(req.query.leadTimeDays as string) : 2.5;
      const safetyDays = req.query.safetyDays ? parseFloat(req.query.safetyDays as string) : 2.5;
      const growthFactor = 1.0;
      const inventoryBufferPct = req.query.inventoryBufferPct !== undefined
        ? parseFloat(req.query.inventoryBufferPct as string)
        : 10;
      const forceRefresh = req.query.force === 'true';

      let manualOverrides: Record<string, number> = {};
      if (req.query.overrides) {
        try {
          manualOverrides = JSON.parse(req.query.overrides as string);
        } catch (e) {}
      }

      const forecast = await calculateProductionForecast({
        period,
        leadTimeDays,
        safetyDays,
        growthFactor,
        inventoryBufferPct: Number.isFinite(inventoryBufferPct) ? inventoryBufferPct : 10,
        manualOverrides,
        forceRefresh
      });

      res.json(forecast);
    } catch (err: any) {
      console.error('[GET /api/production/forecast] Error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/production/forecast/quick-purchase', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'supervisor_produccion', 'produccion'].includes(role);
      if (!isAllowed) return res.status(403).json({ error: "Forbidden" });

      const { proveedor, items, fechaCompra, folio, notas } = req.body;
      if (!proveedor || !Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: "Datos incompletos para generar compra" });
      }

      const results = [];
      for (const item of items) {
        if (!item.nombre || !item.cantidad || item.cantidad <= 0) continue;
        const purchaseRecordData = {
          fechaCompra: fechaCompra || new Date().toISOString().slice(0, 10),
          folio: folio || `ORD-${proveedor.slice(0, 4).toUpperCase()}-${Date.now().toString().slice(-4)}`,
          itemNombre: item.nombre,
          isIngredient: item.tipo === 'ingrediente',
          proveedor,
          empaqueTipo: item.presentacion || item.unidadBase || 'Unidad',
          empaquesCantidad: 1,
          contenidoPorEmpaque: item.cantidad,
          unidadBase: item.unidadBase || 'kg',
          costoTotal: item.costoTotal || (item.cantidad * (item.costoUnitario || 0)),
          impuestoTipo: 'sin_iva' as const,
          notas: notas || `Generado automáticamente desde Pronóstico y Abasto (Lead Time 2.5d)`
        };
        const recorded = await recordPurchase(purchaseRecordData);
        results.push(recorded);
      }

      res.json({ success: true, count: results.length, records: results });
    } catch (err: any) {
      console.error('[POST /api/production/forecast/quick-purchase] Error:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // ==========================================
  // CONTABILIDAD Y BALANCES (Google Sheets)
  // ==========================================

  const checkContabilidadAccess = async (req: AuthRequest): Promise<boolean> => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (['admin', 'gerencia', 'auxiliar_contable'].includes(role)) return true;
      if (req.user?.uid === 'local-admin' || req.user?.uid?.startsWith('local-')) return true;
      const st = loadState();
      const localUser = (st.users || []).find((u: any) => u.username === req.user!.uid || u.email === req.user!.email || (u.id && String(u.id) === req.user!.uid));
      if (localUser?.role === 'auxiliar_contable') return true;
      if (localUser?.extraMenus && Array.isArray(localUser.extraMenus) && localUser.extraMenus.includes('contabilidad')) {
        if (localUser.extraMenusExpiresAt) {
          const today = new Date().toISOString().slice(0, 10);
          if (today > localUser.extraMenusExpiresAt) return false;
        }
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  // GET Movimientos (con filtros y paginación)
  app.get('/api/contabilidad/movimientos', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkContabilidadAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para acceder a Contabilidad" });

      const all = loadLocalContabilidad();
      const {
        year,
        mes,
        semana,
        cuentaMenor,
        tipo,
        cuentaFiscal,
        search,
        page = '1',
        limit = '50'
      } = req.query;

      let filtered = all;

      if (year) {
        const yNum = parseInt(String(year), 10);
        if (!isNaN(yNum)) filtered = filtered.filter(m => m.año === yNum);
      }
      if (mes) {
        const mStr = String(mes).toLowerCase().trim();
        filtered = filtered.filter(m => (m.mes || '').toLowerCase().trim() === mStr);
      }
      if (semana) {
        const semNum = parseInt(String(semana), 10);
        if (!isNaN(semNum)) filtered = filtered.filter(m => m.semanaNum === semNum);
      }
      if (cuentaMenor) {
        const cmStr = String(cuentaMenor).toLowerCase().trim();
        filtered = filtered.filter(m => (m.cuentaMenor || '').toLowerCase().trim() === cmStr);
      }
      if (tipo) {
        const tStr = String(tipo).toLowerCase().trim();
        filtered = filtered.filter(m => (m.tipoMovimiento || '').toLowerCase().trim() === tStr);
      }
      if (cuentaFiscal) {
        const cfStr = String(cuentaFiscal).toLowerCase().trim();
        filtered = filtered.filter(m => (m.cuentaFiscal || '').toLowerCase().trim() === cfStr);
      }
      if (search) {
        const q = String(search).toLowerCase().trim();
        filtered = filtered.filter(m =>
          (m.motivo || '').toLowerCase().includes(q) ||
          (m.autoriza || '').toLowerCase().includes(q) ||
          (m.folio || '').toLowerCase().includes(q) ||
          (m.cuentaMenor || '').toLowerCase().includes(q)
        );
      }

      let totalEntradas = 0;
      let totalSalidas = 0;
      let totalNeto = 0;
      let totalLeche = 0;
      let totalLitrosLeche = 0;

      filtered.forEach(m => {
        const monto = Math.abs(Number(m.monto) || 0);
        if ((m.tipoMovimiento || '').toLowerCase() === 'entrada') totalEntradas += monto;
        if ((m.tipoMovimiento || '').toLowerCase() === 'salida') totalSalidas += monto;
        totalNeto += (Number(m.totalNeto) || 0);
        if ((m.cuentaMenor || '').toLowerCase() === 'leche') {
          totalLeche += (m.litros && m.precioPorLitro ? m.litros * m.precioPorLitro : monto);
          if (m.litros) totalLitrosLeche += Number(m.litros) || 0;
        }
      });

      const pageNum = Math.max(1, parseInt(String(page), 10) || 1);
      const limitNum = Math.max(1, Math.min(200, parseInt(String(limit), 10) || 50));
      const total = filtered.length;
      const totalPages = Math.ceil(total / limitNum) || 1;
      const startIndex = (pageNum - 1) * limitNum;
      const paginated = filtered.slice(startIndex, startIndex + limitNum);

      res.json({
        movimientos: paginated,
        total,
        page: pageNum,
        totalPages,
        summary: {
          totalEntradas: Number(totalEntradas.toFixed(2)),
          totalSalidas: Number(totalSalidas.toFixed(2)),
          totalNeto: Number(totalNeto.toFixed(2)),
          totalLeche: Number(totalLeche.toFixed(2)),
          totalLitrosLeche: Number(totalLitrosLeche.toFixed(2))
        }
      });
    } catch (err: any) {
      console.error('[contabilidad] Error en GET /api/contabilidad/movimientos:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // POST Nuevo Movimiento
  app.post('/api/contabilidad/movimientos', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkContabilidadAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para registrar en Contabilidad" });

      const {
        fecha,
        empresa,
        tipoMovimiento,
        cuentaMenor,
        monto,
        motivo,
        autoriza,
        cuentaFiscal,
        folio,
        litros,
        precioPorLitro,
        routeId,
        routeName
      } = req.body;

      if (!fecha) return res.status(400).json({ error: "La fecha es obligatoria" });
      if (!cuentaMenor) return res.status(400).json({ error: "La cuenta menor es obligatoria" });

      const newMov = await createMovimiento({
        fecha,
        empresa: empresa || 'Quesería',
        tipoMovimiento: tipoMovimiento || 'Salida',
        cuentaMenor,
        monto: Number(monto) || 0,
        motivo: motivo || '',
        autoriza: autoriza || req.user?.displayName || req.user?.email || 'Usuario',
        cuentaFiscal: cuentaFiscal || 'Efectivo',
        folio: folio || '',
        litros: litros !== undefined && litros !== '' ? Number(litros) : undefined,
        precioPorLitro: precioPorLitro !== undefined && precioPorLitro !== '' ? Number(precioPorLitro) : undefined,
        routeId: routeId || undefined,
        routeName: routeName || undefined
      });

      res.json({ success: true, movimiento: newMov });
    } catch (err: any) {
      console.error('[contabilidad] Error en POST /api/contabilidad/movimientos:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // DELETE Movimiento
  app.delete('/api/contabilidad/movimientos/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkContabilidadAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para eliminar en Contabilidad" });

      const result = deleteLocalMovimiento(req.params.id);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // GET Balances P&L (Semanal, Mensual, Anual)
  app.get('/api/contabilidad/balances', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkContabilidadAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para ver Balances" });

      const yearParam = req.query.year ? parseInt(String(req.query.year), 10) : undefined;
      const balances = calculateContabilidadBalances(yearParam);
      res.json({ success: true, balances });
    } catch (err: any) {
      console.error('[contabilidad] Error en GET /api/contabilidad/balances:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // POST Forzar Resincronización desde Google Sheets
  app.post('/api/contabilidad/sync-sheets', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkContabilidadAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para sincronizar Contabilidad" });

      const rows = await fetchGoogleSheetContabilidad();
      res.json({ success: true, count: rows.length });
    } catch (err: any) {
      console.error('[contabilidad] Error en POST /api/contabilidad/sync-sheets:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // GET Estado de Resultados (Semana, Mes, Año con comparativo vs anterior y vs año pasado)
  app.get('/api/contabilidad/estado-resultados', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkContabilidadAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para ver Estado de Resultados" });

      const { tipo, year, semana, mes } = req.query;
      const result = calculateEstadoResultados({
        tipo: (tipo as any) || 'semana',
        año: year ? parseInt(String(year), 10) : undefined,
        semana: semana ? parseInt(String(semana), 10) : undefined,
        mes: mes ? String(mes) : undefined
      });
      res.json({ success: true, ...result });
    } catch (err: any) {
      console.error('[contabilidad] Error en GET /api/contabilidad/estado-resultados:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // GET Balance de Efectivo / Caja Chica
  app.get('/api/contabilidad/caja-chica', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkContabilidadAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para ver Caja Chica" });

      const balance = getCajaChicaBalance();
      res.json({ success: true, ...balance });
    } catch (err: any) {
      console.error('[contabilidad] Error en GET /api/contabilidad/caja-chica:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // POST Depósito a Banco (Traspaso Efectivo -> Banco sin alterar Estado de Resultados)
  app.post('/api/contabilidad/deposito-banco', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkContabilidadAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para registrar depósitos bancarios" });

      const { fecha, monto, cuentaOrigen, cuentaDestino, folio, motivo } = req.body;
      const autoriza = req.user?.displayName || req.user?.email || 'Auxiliar Contable';

      const result = await createDepositoBancario({
        fecha,
        monto: Number(monto) || 0,
        cuentaOrigen,
        cuentaDestino,
        folio,
        motivo,
        autoriza
      });

      if (!result.success) {
        return res.status(400).json(result);
      }
      res.json(result);
    } catch (err: any) {
      console.error('[contabilidad] Error en POST /api/contabilidad/deposito-banco:', err);
      res.status(500).json({ success: false, message: err.message });
    }
  });

  // ==========================================
  // RECURSOS HUMANOS (Google Sheets & Local Store)
  // ==========================================
  const checkRHAccess = async (req: AuthRequest): Promise<boolean> => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (['admin', 'gerencia', 'rh', 'recursos_humanos'].includes(role)) return true;
      if (req.user?.uid === 'local-admin' || req.user?.uid === 'local-rh' || req.user?.uid?.startsWith('local-')) return true;
      const st = loadState();
      const localUser = (st.users || []).find((u: any) => u.username === req.user!.uid || u.email === req.user!.email || (u.id && String(u.id) === req.user!.uid));
      if (localUser?.role && ['admin', 'gerencia', 'rh', 'recursos_humanos'].includes(localUser.role)) return true;
      if (localUser?.extraMenus && Array.isArray(localUser.extraMenus) && (localUser.extraMenus.includes('recursos_humanos') || localUser.extraMenus.includes('rh') || localUser.extraMenus.includes('checadas') || localUser.extraMenus.includes('nomina'))) {
        if (localUser.extraMenusExpiresAt) {
          const today = new Date().toISOString().slice(0, 10);
          if (today > localUser.extraMenusExpiresAt) return false;
        }
        return true;
      }
      return false;
    } catch {
      return false;
    }
  };

  const checkGerenciaOrAdmin = async (req: AuthRequest): Promise<boolean> => {
    try {
      const role = await getUserRole(req.user!.uid);
      if (['admin', 'gerencia'].includes(role)) return true;
      if (req.user?.uid === 'local-admin' || req.user?.uid === 'local-gerencia') return true;
      const st = loadState();
      const localUser = (st.users || []).find((u: any) => u.username === req.user!.uid || u.email === req.user!.email || (u.id && String(u.id) === req.user!.uid));
      if (localUser?.role && ['admin', 'gerencia'].includes(localUser.role)) return true;
      return false;
    } catch {
      return false;
    }
  };

  // GET Empleados (con filtros y estadísticas)
  app.get('/api/rh/empleados', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = await checkRHAccess(req) || ['supervisor_rutas', 'supervisor', 'admin', 'gerencia', 'rh', 'recursos_humanos'].includes(role) || req.user?.uid?.startsWith('local-');
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para ver Recursos Humanos" });

      let empleados = loadLocalRH();
      if (empleados.length === 0) {
        const synced = await syncRHFromSheets();
        empleados = synced.empleados;
      }

      const { search, estatus, departamento, puesto, tipoSalario } = req.query as Record<string, string>;
      let filtered = [...empleados];

      if (estatus && estatus !== 'TODOS') {
        filtered = filtered.filter(e => e.estatus === estatus);
      }
      if (departamento && departamento !== 'TODOS') {
        filtered = filtered.filter(e => e.departamento?.toUpperCase().includes(departamento.toUpperCase()));
      }
      if (puesto && puesto !== 'TODOS') {
        filtered = filtered.filter(e => e.puesto?.toUpperCase().includes(puesto.toUpperCase()));
      }
      if (tipoSalario && tipoSalario !== 'TODOS') {
        filtered = filtered.filter(e => e.tipoSalario?.toLowerCase() === tipoSalario.toLowerCase());
      }
      if (search && search.trim()) {
        const q = search.trim().toLowerCase();
        filtered = filtered.filter(e =>
          e.nombreCompleto.toLowerCase().includes(q) ||
          String(e.numeroEmpleado).includes(q) ||
          (e.telefonoWhatsapp && e.telefonoWhatsapp.includes(q)) ||
          (e.puesto && e.puesto.toLowerCase().includes(q)) ||
          (e.curp && e.curp.toLowerCase().includes(q))
        );
      }

      const stats = getRHStats(empleados);
      res.json({ success: true, count: filtered.length, empleados: filtered, stats });
    } catch (err: any) {
      console.error('[rhService] Error en GET /api/rh/empleados:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // GET Siguiente Número de Empleado
  app.get('/api/rh/next-numero', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkRHAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado" });
      const nextNumero = getNextNumeroEmpleado();
      res.json({ success: true, nextNumero });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST Nuevo Empleado (Paso 2: Alta sincronizada con Google Sheets)
  app.post('/api/rh/empleados', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkRHAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para registrar colaboradores" });

      const newEmp = await createEmpleado(req.body);
      // Cascada automática a Checadas y Nómina
      try {
        await syncChecadasFromSheets();
        await sincronizarNominaSemanal(true);
      } catch (cascadeErr) {
        console.warn('Notice cascading new employee to Checadas/Nomina:', cascadeErr);
      }
      res.json({ success: true, empleado: newEmp });
    } catch (err: any) {
      console.error('[rhService] Error en POST /api/rh/empleados:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // PUT Editar Empleado (Paso 2: Edición sincronizada)
  app.put('/api/rh/empleados/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkRHAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para editar colaboradores" });

      const updated = await updateEmpleado(req.params.id, req.body);
      // Cascada automática de cambios en sueldoBase, jornada y tipoSalario a Checadas y Nómina
      try {
        await syncChecadasFromSheets();
        await sincronizarNominaSemanal(true);
      } catch (cascadeErr) {
        console.warn('Notice cascading employee update to Checadas/Nomina:', cascadeErr);
      }
      res.json({ success: true, empleado: updated });
    } catch (err: any) {
      console.error('[rhService] Error en PUT /api/rh/empleados/:id:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // POST Baja de Empleado (Paso 2: Baja con fecha)
  app.post('/api/rh/empleados/:id/baja', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkRHAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para dar de baja colaboradores" });

      const { fechaBaja, motivo } = req.body;
      const updated = await darDeBajaEmpleado(req.params.id, fechaBaja, motivo);
      // Desactivar inmediatamente de Checadas y Nómina
      try {
        await syncChecadasFromSheets();
        await sincronizarNominaSemanal(true);
      } catch (cascadeErr) {
        console.warn('Notice cascading employee baja to Checadas/Nomina:', cascadeErr);
      }
      res.json({ success: true, empleado: updated });
    } catch (err: any) {
      console.error('[rhService] Error en POST /api/rh/empleados/:id/baja:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // POST Reactivar Empleado
  app.post('/api/rh/empleados/:id/reactivar', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkRHAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para reactivar colaboradores" });

      const { fechaIngreso } = req.body;
      const updated = await reactivarEmpleado(req.params.id, fechaIngreso);
      try {
        await syncChecadasFromSheets();
        await sincronizarNominaSemanal(true);
      } catch (cascadeErr) {
        console.warn('Notice cascading employee reactivar to Checadas/Nomina:', cascadeErr);
      }
      res.json({ success: true, empleado: updated });
    } catch (err: any) {
      console.error('[rhService] Error en POST /api/rh/empleados/:id/reactivar:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // POST Sincronizar bajo demanda desde Google Sheets (Exclusivo Gerencia y Admin)
  app.post('/api/rh/sync-sheets', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkGerenciaOrAdmin(req);
      if (!isAllowed) return res.status(403).json({ error: "Acceso restringido: Solo Gerencia y Administrador pueden sincronizar con Google Sheets." });

      const result = await syncRHFromSheets();
      const stats = getRHStats(result.empleados);
      res.json({ success: true, count: result.count, empleados: result.empleados, stats });
    } catch (err: any) {
      console.error('[rhService] Error en POST /api/rh/sync-sheets:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // GET Checadas (asistencia semanal y navegador de histórico)
  app.get('/api/rh/checadas', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkRHAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para ver Checadas" });

      const store = loadStore();
      const semanaId = (req.query.semanaId as string) || store.semanaActiva.id;

      let targetSemana = store.semanaActiva;
      if (semanaId && semanaId !== store.semanaActiva.id) {
        const found = store.historico.find(s => s.id === semanaId);
        if (found) targetSemana = found;
      }

      // Si no hay colaboradores en semana activa, intentar sync
      if (targetSemana.empleados.length === 0) {
        const synced = await syncChecadasFromSheets();
        targetSemana = synced.semanaActiva;
      }

      const semanasDisponibles = [
        {
          id: store.semanaActiva.id,
          semana: store.semanaActiva.semana,
          anio: store.semanaActiva.anio,
          periodo: store.semanaActiva.periodo,
          cerrada: false,
          esActiva: true
        },
        ...store.historico.map(h => ({
          id: h.id,
          semana: h.semana,
          anio: h.anio,
          periodo: h.periodo,
          cerrada: true,
          fechaCierre: h.fechaCierre,
          esActiva: false
        }))
      ];

      const stats = getChecadasStats(targetSemana.empleados);
      res.json({
        success: true,
        semanaActual: targetSemana,
        semanasDisponibles,
        stats
      });
    } catch (err: any) {
      console.error('[checadasService] Error en GET /api/rh/checadas:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // POST Archivar Semana actual y abrir siguiente semana
  app.post('/api/rh/checadas/archivar', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkRHAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para archivar Checadas" });

      const result = await archivarSemanaActual();
      res.json({ success: true, semanaArchivada: result.semanaArchivada, nuevaSemanaActiva: result.nuevaSemanaActiva });
    } catch (err: any) {
      console.error('[checadasService] Error en POST /api/rh/checadas/archivar:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // PUT Actualizar Checada de un Día para un Empleado
  app.put('/api/rh/checadas/:row/dia', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkRHAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para editar Checadas" });

      const rowNumber = parseInt(req.params.row, 10);
      const { dia, entrada1, salida1, entrada2, salida2 } = req.body;
      if (!dia) return res.status(400).json({ error: "Día requerido" });

      const updated = await updateChecadaDay(rowNumber, dia, { entrada1, salida1, entrada2, salida2 });
      res.json({ success: true, empleado: updated });
    } catch (err: any) {
      console.error('[checadasService] Error en PUT /api/rh/checadas/:row/dia:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // PUT Actualizar Incapacidades y Vacaciones
  app.put('/api/rh/checadas/:row/incapacidades-vacaciones', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkRHAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para editar Checadas" });

      const rowNumber = parseInt(req.params.row, 10);
      const { incapacidades, vacaciones } = req.body;
      const updated = await updateIncapacidadesVacaciones(rowNumber, Number(incapacidades) || 0, Number(vacaciones) || 0);
      res.json({ success: true, empleado: updated });
    } catch (err: any) {
      console.error('[checadasService] Error en PUT /api/rh/checadas/:row/incapacidades-vacaciones:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // POST Sincronizar Checadas bajo demanda (Exclusivo Gerencia y Admin)
  app.post('/api/rh/checadas/sync', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkGerenciaOrAdmin(req);
      if (!isAllowed) return res.status(403).json({ error: "Acceso restringido: Solo Gerencia y Administrador pueden sincronizar con Google Sheets." });

      const result = await syncChecadasFromSheets();
      const stats = getChecadasStats(result.semanaActiva.empleados);
      res.json({ success: true, semanaActiva: result.semanaActiva, historicoCount: result.historico.length, stats });
    } catch (err: any) {
      console.error('[checadasService] Error en POST /api/rh/checadas/sync:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // ==========================================
  // NÓMINA & RECIBOS DIGITALES
  // ==========================================

  // GET Nómina (semana activa o semana histórica)
  app.get('/api/rh/nomina', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkRHAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para ver Nómina" });

      const store = loadNominaStore();
      const semanaId = (req.query.semanaId as string) || store.semanaActiva.id;

      let targetSemana = store.semanaActiva;
      if (semanaId && semanaId !== store.semanaActiva.id) {
        const found = store.historico.find(s => s.id === semanaId);
        if (found) targetSemana = found;
      }

      // Si la semana activa no tiene empleados, inicializarla desde Checadas/RH
      if (targetSemana.empleados.length === 0) {
        targetSemana = await sincronizarNominaSemanal(false);
      }

      const semanasDisponibles = [
        {
          id: store.semanaActiva.id,
          semanaNum: store.semanaActiva.semanaNum,
          anio: store.semanaActiva.anio,
          periodo: store.semanaActiva.periodo,
          cerrada: false,
          esActiva: true
        },
        ...store.historico.map(h => ({
          id: h.id,
          semanaNum: h.semanaNum,
          anio: h.anio,
          periodo: h.periodo,
          cerrada: true,
          fechaCierre: h.fechaCierre,
          esActiva: false
        }))
      ];

      res.json({
        success: true,
        semanaActual: targetSemana,
        semanasDisponibles,
        totales: targetSemana.totales
      });
    } catch (err: any) {
      console.error('[nominaService] Error en GET /api/rh/nomina:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // POST Recalcular / Sincronizar Nómina con Checadas y RH (Exclusivo Gerencia y Admin)
  app.post('/api/rh/nomina/recalcular', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkGerenciaOrAdmin(req);
      if (!isAllowed) return res.status(403).json({ error: "Acceso restringido: Solo Gerencia y Administrador pueden sincronizar o recalcular Nómina." });

      const forzar = req.body?.forzar === true;
      const semana = await sincronizarNominaSemanal(forzar);
      res.json({ success: true, semanaActual: semana, totales: semana.totales });
    } catch (err: any) {
      console.error('[nominaService] Error en POST /api/rh/nomina/recalcular:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // POST Sincronizar nómina desde Google Sheets (Exclusivo Gerencia y Admin)
  app.post('/api/rh/nomina/sync-sheets', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkGerenciaOrAdmin(req);
      if (!isAllowed) return res.status(403).json({ error: "Acceso restringido: Solo Gerencia y Administrador pueden sincronizar con Google Sheets." });

      const semana = await sincronizarNominaSemanal(true);
      res.json({ success: true, semanaActual: semana, totales: semana.totales });
    } catch (err: any) {
      console.error('[nominaService] Error en POST /api/rh/nomina/sync-sheets:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // PUT Actualizar ajustes variables de un colaborador (Gasolina, Tienda, Bonos, etc.)
  app.put('/api/rh/nomina/:row', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkRHAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para editar Nómina" });

      const store = loadNominaStore();
      // Bloqueo estricto: Una semana cerrada solo puede modificarse en Google Sheets y no en la app
      if (store.semanaActiva.cerrada) {
        return res.status(403).json({
          error: "La semana de nómina está CERRADA. Por seguridad, no se puede modificar desde la aplicación. Las modificaciones deben realizarse directamente en Google Sheets y sincronizarse."
        });
      }

      const updated = updateEmpleadoAjustes(req.params.row, req.body);
      const updatedStore = loadNominaStore();
      res.json({ success: true, empleado: updated, totales: updatedStore.semanaActiva.totales });
    } catch (err: any) {
      console.error('[nominaService] Error en PUT /api/rh/nomina/:row:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // POST Marcar Recibo como enviado por WhatsApp
  app.post('/api/rh/nomina/whatsapp-enviado/:row', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkRHAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado" });

      const updated = markWhatsAppEnviado(req.params.row, req.body?.enviado !== false);
      res.json({ success: true, empleado: updated });
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // POST Archivar Nómina de la semana en Histórico y Google Sheets/Drive
  app.post('/api/rh/nomina/archivar', requireAuth, async (req: AuthRequest, res) => {
    try {
      const isAllowed = await checkRHAccess(req);
      if (!isAllowed) return res.status(403).json({ error: "No autorizado para archivar Nómina" });

      const result = await archivarSemanaNomina();
      res.json(result);
    } catch (err: any) {
      console.error('[nominaService] Error en POST /api/rh/nomina/archivar:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // GET Nómina Rutas consolidada (con formato reciboruta y desglose de tickets)
  app.get('/api/rh/nomina-rutas', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isRHOrAdmin = ['admin', 'gerencia', 'rh', 'recursos_humanos'].includes(role) || req.user?.uid?.startsWith('local-');
      const isOperator = role === 'operator';
      if (!isRHOrAdmin && !isOperator) {
        return res.status(403).json({ error: "No autorizado para consultar nómina de rutas" });
      }

      const semanaId = req.query.semanaId as string;
      const rutas = getNominaRutas(semanaId);
      res.json({ success: true, rutas });
    } catch (err: any) {
      console.error('[nominaService] Error en GET /api/rh/nomina-rutas:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // PUT Actualizar chofer o ajustes de nómina de una ruta específica
  app.put('/api/rh/nomina-rutas/:routeId', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'rh', 'recursos_humanos'].includes(role) || req.user?.uid?.startsWith('local-');
      if (!isAllowed) {
        return res.status(403).json({ error: "Solo gerencia o administradores pueden modificar nómina o choferes de rutas" });
      }

      const store = loadNominaStore();
      const isOnlyAssigningDriver = req.body?.empleadoNombre !== undefined && req.body?.faltas === undefined && req.body?.prestamos === undefined && req.body?.abonos === undefined;
      if (store.semanaActiva.cerrada && !isOnlyAssigningDriver) {
        return res.status(403).json({
          error: "La semana de nómina está CERRADA. Por seguridad, no se puede modificar desde la aplicación."
        });
      }

      const { routeId } = req.params;
      const semanaId = req.body?.semanaId;
      const updated = updateNominaRuta(routeId, req.body, semanaId);

      // Sincronizar en memoria _cachedState para que ninguna otra llamada lo sobreescriba
      try {
        const curState = loadState();
        if (!curState.settings) curState.settings = {};
        if (!curState.settings.routeEmployees) curState.settings.routeEmployees = {};
        if (!curState.settings.baseSalaries) curState.settings.baseSalaries = {};
        const rName = String(routeId).startsWith('Ruta') ? String(routeId) : `Ruta ${routeId}`;
        const numId = String(routeId).replace(/\D/g, '');

        if (req.body?.empleadoNombre !== undefined) {
          curState.settings.routeEmployees[String(routeId)] = req.body.empleadoNombre;
          curState.settings.routeEmployees[rName] = req.body.empleadoNombre;
          if (numId) curState.settings.routeEmployees[numId] = req.body.empleadoNombre;
        }
        if (req.body?.salarioBase !== undefined) {
          const salNum = Number(req.body.salarioBase);
          curState.settings.baseSalaries[String(routeId)] = salNum;
          curState.settings.baseSalaries[rName] = salNum;
          if (numId) curState.settings.baseSalaries[numId] = salNum;
        }
        saveState(curState);
      } catch (stErr: any) {
        console.error('[PUT /api/rh/nomina-rutas/:routeId] Error sincronizando state:', stErr?.message);
      }

      res.json({ success: true, ruta: updated });
    } catch (err: any) {
      console.error('[nominaService] Error en PUT /api/rh/nomina-rutas/:routeId:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // POST Guardar y Fijar Asignaciones de Rutas Masivas (Solo Gerencia y Admin)
  app.post('/api/rh/nomina-rutas/bulk-assign', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'rh', 'recursos_humanos'].includes(role) || req.user?.uid?.startsWith('local-');
      if (!isAllowed) {
        return res.status(403).json({ error: "Solo gerencia o administradores pueden fijar y guardar asignaciones de choferes a rutas." });
      }

      const { assignments, semanaId } = req.body;
      if (!Array.isArray(assignments)) {
        return res.status(400).json({ error: "Se requiere un arreglo de assignments." });
      }

      const store = loadNominaStore();
      if (!store.rutaChoferesPermanentes) store.rutaChoferesPermanentes = {};
      if (!store.rutaSalariosPermanentes) store.rutaSalariosPermanentes = {};

      const curState = loadState();
      if (!curState.settings) curState.settings = {};
      if (!curState.settings.routeEmployees) curState.settings.routeEmployees = {};
      if (!curState.settings.baseSalaries) curState.settings.baseSalaries = {};

      for (const a of assignments) {
        const routeId = String(a.routeId || '');
        const routeName = a.routeName || (routeId.startsWith('Ruta') ? routeId : `Ruta ${routeId}`);
        const numId = routeId.replace(/\D/g, '');
        const empNombre = a.empleadoNombre !== undefined ? String(a.empleadoNombre).trim() : '';

        // 1. Guardar en nómina permanente
        store.rutaChoferesPermanentes[routeId] = empNombre;
        store.rutaChoferesPermanentes[routeName] = empNombre;
        if (numId) store.rutaChoferesPermanentes[numId] = empNombre;

        // 2. Guardar en settings de estado maestro
        curState.settings.routeEmployees[routeId] = empNombre;
        curState.settings.routeEmployees[routeName] = empNombre;
        if (numId) {
          curState.settings.routeEmployees[numId] = empNombre;
          curState.settings.routeEmployees[`Ruta ${numId}`] = empNombre;
        }

        // Sueldo base si viene especificado
        if (a.salarioBase !== undefined && Number(a.salarioBase) > 0) {
          const sal = Number(a.salarioBase);
          store.rutaSalariosPermanentes[routeId] = sal;
          store.rutaSalariosPermanentes[routeName] = sal;
          if (numId) store.rutaSalariosPermanentes[numId] = sal;

          curState.settings.baseSalaries[routeId] = sal;
          curState.settings.baseSalaries[routeName] = sal;
          if (numId) {
            curState.settings.baseSalaries[numId] = sal;
            curState.settings.baseSalaries[`Ruta ${numId}`] = sal;
          }
        }

        // 3. Aplicar en la semana activa/seleccionada
        updateNominaRuta(routeId, { empleadoNombre: empNombre, salarioBase: a.salarioBase }, semanaId);
      }

      saveNominaStore(store);
      saveState(curState);

      // Respaldar permanentemente en Google Sheets (Sin SQL) preservando TODAS las rutas (activas y deshabilitadas)
      saveRouteAssignmentsToGoogleSheet(
        buildAllRoutesSheetPayload(curState, assignments),
        req.user?.uid || 'Gerencia / Admin'
      ).catch(sheetErr => console.error('[bulk-assign] Error guardando en Google Sheets:', sheetErr));

      const rutas = getNominaRutas(semanaId);
      res.json({ success: true, message: "Asignaciones guardadas y fijadas exitosamente en Google Sheets.", rutas });
    } catch (err: any) {
      console.error('[nominaService] Error en POST /api/rh/nomina-rutas/bulk-assign:', err);
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // GET Lista de choferes/ruteros activos para selectores de rutas
  app.get('/api/rh/choferes-rutas', requireAuth, async (req: AuthRequest, res) => {
    try {
      const empleados = loadLocalRH();
      const activos = empleados.filter((e: any) => {
        const st = (e.estatus || e.status || '').toLowerCase().trim();
        return st !== 'baja' && st !== 'inactivo';
      });

      const choferes = activos.map((e: any) => ({
        id: e.id || String(e.numeroEmpleado),
        numeroEmpleado: e.numeroEmpleado,
        nombreCompleto: e.nombreCompleto,
        puesto: e.puesto,
        departamento: e.departamento,
        tipoSalario: e.tipoSalario,
        sueldoBase: e.sueldoBase || 2200,
        telefonoWhatsapp: e.telefonoWhatsapp || e.telefono || '',
        status: 'activo'
      }));

      res.json({ success: true, choferes });
    } catch (err: any) {
      console.error('[rhService] Error en GET /api/rh/choferes-rutas:', err);
      res.status(500).json({ error: err.message });
    }
  });

  // Production KPIs Endpoint (Histórico depurado 2025-2026 + Producción Actual App)
  app.get('/api/production/kpis', requireAuth, (req, res) => {
    try {
      const { startDate, endDate, categoria, lineId, source } = req.query as Record<string, string>;
      const srcMode = source === 'historical' || source === 'live' ? source : 'all';
      const kpis = getUnifiedProductionKPIs({ startDate, endDate, categoria, lineId, source: srcMode });
      res.json(kpis);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  // Production Lines Endpoints
  app.get('/api/production-lines/reports', requireAuth, (req, res) => {
    try {
      const line = req.query.line as string | undefined;
      let reports = loadLocalLineReports();
      if (line && line !== 'all') {
        reports = reports.filter(r => r.lineId === line);
      }
      res.json(reports);
    } catch (err: any) {
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/production-lines/report', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'supervisor_produccion', 'produccion_linea', 'produccion'].includes(role);
      if (!isAllowed) return res.status(403).json({ error: "Forbidden" });
      const result = await createLineReport(req.body);
      // Si el reporte incluye kg obtenidos de pasta/tina, generar automáticamente el lote para Empaque
      if (result.success && result.report && Number(result.report.kgObtenidos) > 0) {
        try {
          const lotSync = await syncLineReportToProductionLot(result.report);
          if (lotSync) {
            result.message = `${result.message} | Lote ${lotSync.lote} generado para Empaque (${result.report.kgObtenidos} kg disponibles)`;
            (result as any).lotCode = lotSync.lote;
          }
        } catch (lotErr: any) {
          console.error('[server] Error sincronizando lote de línea a empaque:', lotErr);
        }
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });

  app.delete('/api/production-lines/report/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
      const role = await getUserRole(req.user!.uid);
      const isAllowed = ['admin', 'gerencia', 'supervisor_produccion'].includes(role);
      if (!isAllowed) return res.status(403).json({ error: "Forbidden" });
      const result = deleteLineReport(req.params.id);
      if (result.success) {
        removeLineReportBatch(req.params.id);
      }
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ success: false, message: err.message });
    }
  });


  // ============================================================================
  // MÓDULO DE FORMATOS (SOLO PDF · SOLO DESCARGA · FILTRADO ESTRICTO POR ROL)
  // ============================================================================
  const resolveFormatosRole = async (req: AuthRequest): Promise<string> => {
    // 1. Si viene usuario Firebase autenticado real, consultar su rol en servidor
    if (req.user?.uid && !req.user.uid.startsWith('local-')) {
      try {
        const dbRole = String((await getUserRole(req.user.uid)) || '').trim().toLowerCase();
        if (dbRole) return dbRole;
      } catch {}
    }

    // 2. Si viene X-Username, cruzar contra state.users para usar el rol autoritativo del servidor
    const rawUsername = String(req.headers['x-username'] || '').trim().toLowerCase();
    if (rawUsername) {
      try {
        const curState = loadState();
        const matched = (curState.users || []).find(
          (u: any) => String(u.username || '').trim().toLowerCase() === rawUsername
        );
        if (matched && matched.role) {
          return String(matched.role).trim().toLowerCase();
        }
      } catch {}
    }

    // 3. Fallback a X-User-Role / query.role
    return String(req.headers['x-user-role'] || req.query.role || '').trim().toLowerCase();
  };

  app.get('/api/formatos', requireAuth, async (req: AuthRequest, res) => {
    try {
      const effectiveRole = await resolveFormatosRole(req);
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const result = await listFormatosFilesForRole(effectiveRole, forceRefresh);
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, role: effectiveRole, ...result });
    } catch (err: any) {
      console.error('[GET /api/formatos] Error:', err?.message || err);
      res.status(err?.statusCode || 500).json({
        success: false,
        error: err?.message || 'No se pudo cargar la lista de formatos.'
      });
    }
  });

  app.get('/api/formatos/:fileId/download', requireAuth, async (req: AuthRequest, res) => {
    try {
      const effectiveRole = await resolveFormatosRole(req);
      const { fileId } = req.params;
      const { buffer, contentType, filename } = await downloadFormatoFile(fileId, effectiveRole);
      const asciiFallback = filename.replace(/[^\x20-\x7E]/g, '_').replace(/"/g, '');
      res.setHeader('Content-Type', contentType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`
      );
      res.setHeader('Content-Length', String(buffer.length));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, no-store');
      res.send(buffer);
    } catch (err: any) {
      console.error('[GET /api/formatos/:fileId/download] Error:', err?.message || err);
      res.status(err?.statusCode || 500).json({
        success: false,
        error: err?.message || 'No se pudo descargar el formato.'
      });
    }
  });


  // ============================================================================
  // RECETAS ESTANDARIZADAS, CALCULADORA Y PARÁMETROS DE ALERTAS
  // (Solo admin / gerencia pueden editar recetas o parámetros de alerta)
  // ============================================================================
  app.get('/api/production/recipes', requireAuth, async (_req: AuthRequest, res) => {
    try {
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, ...getRecipesPayload() });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err?.message || 'Error al cargar recetas estándar.' });
    }
  });

  const resolveRecipesEditorRole = async (req: AuthRequest): Promise<string> => {
    const resolved = await resolveFormatosRole(req);
    if (resolved) return resolved;
    if (req.user?.uid === 'local-admin') return 'admin';
    if (req.user?.uid === 'local-gerencia') return 'gerencia';
    return '';
  };

  app.put('/api/production/recipes', requireAuth, async (req: AuthRequest, res) => {
    try {
      const effectiveRole = await resolveRecipesEditorRole(req);
      if (!['admin', 'gerencia'].includes(effectiveRole)) {
        return res.status(403).json({
          success: false,
          message: `Solo Gerencia o Admin pueden modificar recetas estándar o parámetros de alerta (rol detectado: ${effectiveRole || 'ninguno'}).`
        });
      }
      const actor = String(req.headers['x-username'] || req.user?.email || req.user?.uid || effectiveRole);
      const { saved, sheetSync } = await saveRecipesConfigAndSync(req.body, actor);
      const payload = getRecipesPayload();
      res.json({ success: true, ...saved, costMap: payload.costMap, sheetUrl: payload.sheetUrl, sheetSync });
    } catch (err: any) {
      res.status(400).json({ success: false, message: err?.message || 'Error al guardar recetas estándar.' });
    }
  });

  app.post('/api/production/recipes/sync-sheets', requireAuth, async (req: AuthRequest, res) => {
    try {
      const effectiveRole = await resolveRecipesEditorRole(req);
      if (!['admin', 'gerencia'].includes(effectiveRole)) {
        return res.status(403).json({
          success: false,
          message: `Solo Gerencia o Admin pueden sincronizar recetas a Google Sheets (rol detectado: ${effectiveRole || 'ninguno'}).`
        });
      }
      const sheetSync = await forceSyncRecipesToSheet();
      res.json({ success: sheetSync.success, sheetSync });
    } catch (err: any) {
      res.status(500).json({ success: false, message: err?.message || 'Error al sincronizar recetas con Google Sheets.' });
    }
  });

  app.post('/api/production/recipes/calculate', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { recipeId, options } = req.body || {};
      if (!recipeId) return res.status(400).json({ success: false, message: 'recipeId requerido.' });
      const result = calculateRecipeById(recipeId, options || { mode: 'by_base', amount: 100 });
      res.json({ success: true, result });
    } catch (err: any) {
      res.status(400).json({ success: false, message: err?.message || 'Error al calcular receta.' });
    }
  });

  app.post('/api/production/recipes/validate', requireAuth, async (req: AuthRequest, res) => {
    try {
      const { recipeId, input } = req.body || {};
      if (!recipeId) return res.status(400).json({ success: false, message: 'recipeId requerido.' });
      const validation = validateCaptureById(recipeId, input || { baseAmount: 0, ingredients: [] });
      res.json({ success: true, validation });
    } catch (err: any) {
      res.status(400).json({ success: false, message: err?.message || 'Error al validar captura.' });
    }
  });

  // =========================================================================
  // ANÁLISIS DE CLIENTES (200 DÍAS + ZONAS APAGADAS + CRON DOMINGO 12:00 PM)
  // =========================================================================
  app.get('/api/clients/analysis', async (req, res) => {
    try {
      const force = String(req.query.refresh || '') === '1' || String(req.query.refresh || '') === 'true';
      let data = force ? null : loadLocalClientAnalysis();
      if (!data) {
        data = await refreshClientAnalysis200d({
          state: loadState(),
          trigger: force ? 'manual_query' : 'initial_fetch',
          syncToSheet: force
        });
      } else {
        data = {
          ...data,
          nextScheduledRunMx: getNextSundayNoonMx()
        };
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, ...data });
    } catch (err: any) {
      console.error('[GET /api/clients/analysis] Error:', err);
      res.status(500).json({ success: false, error: err?.message || 'Error cargando análisis de clientes.' });
    }
  });

  app.post('/api/clients/analysis/refresh', requireAuth, async (req: AuthRequest, res) => {
    try {
      const effectiveRole = await resolveRecipesEditorRole(req);
      const allowed = ['admin', 'gerencia', 'supervisor', 'supervisor_rutas', 'supervisor_produccion'];
      if (!allowed.includes(effectiveRole)) {
        return res.status(403).json({
          success: false,
          error: `Acceso restringido: Solo Gerencia, Administración o Supervisión pueden actualizar manualmente el análisis de clientes (rol detectado: ${effectiveRole || 'ninguno'}).`
        });
      }
      const actor = String(req.headers['x-username'] || req.user?.email || req.user?.uid || effectiveRole);
      const data = await refreshClientAnalysis200d({
        state: loadState(),
        trigger: `manual:${actor}`,
        syncToSheet: true
      });
      await generateClientAnalysisPdfBuffer(data).catch(() => {});
      invalidateFormatosCache();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ success: true, ...data });
    } catch (err: any) {
      console.error('[POST /api/clients/analysis/refresh] Error:', err);
      res.status(500).json({ success: false, error: err?.message || 'Error actualizando análisis de clientes.' });
    }
  });

  app.get('/api/clients/analysis/pdf', async (_req, res) => {
    try {
      let data = loadLocalClientAnalysis();
      if (!data) {
        data = await refreshClientAnalysis200d({
          state: loadState(),
          trigger: 'pdf_on_demand',
          syncToSheet: false
        });
      }
      const pdfBuffer = await generateClientAnalysisPdfBuffer(data);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="Depuracion_Clientes_Rutas_Trujillos.pdf"');
      res.setHeader('Cache-Control', 'no-store');
      res.send(pdfBuffer);
    } catch (err: any) {
      console.error('[GET /api/clients/analysis/pdf] Error:', err);
      res.status(500).json({ success: false, error: err?.message || 'Error generando PDF del análisis de clientes.' });
    }
  });


  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(
      express.static(distPath, {
        etag: true,
        lastModified: true,
        setHeaders: (res, filePath) => {
          // Los chunks con hash generados por Vite (/assets/*) son inmutables y se cachean 1 año en el dispositivo
          if (filePath.includes(`${path.sep}assets${path.sep}`) || filePath.includes('/assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=86400');
          }
        },
      })
    );
    app.get('*', (req, res) => {
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
