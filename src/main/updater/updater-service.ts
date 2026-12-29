import type { BrowserWindow } from 'electron'
import type {
  InstallReadiness,
  LinuxPackageInstallInstructions,
  QuitAndInstallAdmission,
  UpdateCheckOptions,
  UpdateStatus
} from '../../shared/updater/update-status-types'
import type {
  RemoteServerUpdateInstallOptions,
  RemoteServerUpdateInstallResult,
  RemoteServerUpdaterSnapshot,
  RemoteServerUpdateSupport
} from '../../shared/remote-runtime/host-catalog/remote-server-update'
import type { ReleaseBuild, ReleaseChannel } from '../../shared/updater/release-channel'
import type { ReleaseBuildListOptions } from './releases/updater-release-build-cache'
import type { UpdaterSetupOptions } from './lifecycle/updater-setup'
import type { UpdateInstallMode } from './lifecycle/updater-state'
import { AeroGuardedUpdater } from '../aero/updates/aero-guarded-updater'
import {
  aeroApplyUpdate,
  aeroCheckForUpdates,
  aeroCheckFromMenu,
  aeroIsApplyingUpdate,
  startAeroUpdates
} from '../aero/updates/aero-update-routing'
import { setDesktopReportUpdateStatus } from '../orca-profiles/cloud-auth/desktop-client-report'
import { registerUpdaterService } from './updater-service-slot'

// Fork: AeroGuardedUpdater disables electron-updater; every update entry point below goes to the Aero updater.
const updater = new AeroGuardedUpdater()
setDesktopReportUpdateStatus(() => updater.getUpdateStatus())
registerUpdaterService({
  getUpdateStatus: () => updater.getUpdateStatus(),
  // Fork: an Aero update apply also counts as quitting for an update.
  isQuittingForUpdate: () => updater.isQuittingForUpdate() || aeroIsApplyingUpdate(),
  isNativeUpdateInstallUnderWay: () => updater.isNativeUpdateInstallUnderWay(),
  applyTeamPolicyBeforeQuit: () => updater.applyTeamPolicyBeforeQuit(),
  recordInstallOnQuit: () => updater.recordInstallOnQuit(),
  // Fork: the setting is read when the Aero updater checks; the stock updater must never schedule or download.
  applyAutomaticUpdatesSetting: () => {}
})

export function resolveUpdateInstallMode(isServeMode: boolean): UpdateInstallMode {
  return updater.resolveUpdateInstallMode(isServeMode)
}

export function getUpdateStatus(): UpdateStatus {
  return updater.getUpdateStatus()
}

export function getRemoteServerUpdateSupport(): RemoteServerUpdateSupport {
  return updater.getRemoteServerUpdateSupport()
}

export function getRemoteServerUpdaterSnapshot(runtimeId: string): RemoteServerUpdaterSnapshot {
  return updater.getRemoteServerUpdaterSnapshot(runtimeId)
}

export function checkForRemoteServerUpdate(
  runtimeId: string,
  options?: UpdateCheckOptions
): RemoteServerUpdaterSnapshot {
  return updater.checkForRemoteServerUpdate(runtimeId, options)
}

export function downloadRemoteServerUpdate(runtimeId: string): RemoteServerUpdaterSnapshot {
  return updater.downloadRemoteServerUpdate(runtimeId)
}

export function installRemoteServerUpdate(
  runtimeId: string,
  options?: RemoteServerUpdateInstallOptions
): RemoteServerUpdateInstallResult {
  return updater.installRemoteServerUpdate(runtimeId, options)
}

export function checkForUpdates(): void {
  aeroCheckForUpdates()
}

export function checkForUpdatesFromMenu(_options?: UpdateCheckOptions): void {
  aeroCheckFromMenu()
}

export function applyAutomaticUpdatesSetting(): void {
  // Fork: the setting is read when the Aero updater checks, so there is nothing to apply.
}

export function downloadUpdate(): void {
  // Fork: updates are built locally, never downloaded.
}

export function quitAndInstall(): QuitAndInstallAdmission {
  aeroApplyUpdate()
  // Fork: the Aero updater swaps the install and restarts on its own, after this reply.
  return { accepted: true, deferred: true }
}

export function getInstallReadiness(expectedVersion?: string): InstallReadiness {
  return updater.getInstallReadiness(expectedVersion)
}

export function snoozeRequiredUpdate(): Promise<void> {
  return updater.snoozeRequiredUpdate()
}

export function isQuittingForUpdate(): boolean {
  return updater.isQuittingForUpdate() || aeroIsApplyingUpdate()
}

export function isNativeUpdateInstallUnderWay(): boolean {
  return updater.isNativeUpdateInstallUnderWay()
}

export function applyTeamPolicyBeforeQuit(): void {
  updater.applyTeamPolicyBeforeQuit()
}

export async function getLinuxPackageInstallInstructions(): Promise<LinuxPackageInstallInstructions> {
  return updater.getLinuxPackageInstallInstructions()
}

export async function showLinuxPackage(): Promise<void> {
  return updater.showLinuxPackage()
}

export async function listAvailableReleaseBuilds(
  _channel: ReleaseChannel,
  _options?: ReleaseBuildListOptions
): Promise<ReleaseBuild[]> {
  // Fork: there are no upstream release channels to list.
  return []
}

export function dismissNudge(): void {
  updater.dismissNudge()
}

export function dismissAvailableUpdate(): void {
  updater.dismissAvailableUpdate()
}

export function setupAutoUpdater(
  _mainWindow: BrowserWindow | null,
  opts?: UpdaterSetupOptions
): void {
  // The stock setup would point electron-updater at the upstream feed.
  startAeroUpdates(opts)
}
