import React, { useState, useEffect } from 'react';
import { MeetingMinute, Organization, DirectoryItem } from '../types';
import {
  syncMinuteToGoogleDrive,
  getOrgDriveAccount,
  getOrgDriveWebhookUrl
} from '../services/driveSyncService';
import {
  isDriveOAuthConnected,
  getDriveOAuthAccount,
  connectGoogleDriveOAuth,
  createDriveSubfolder
} from '../services/googleDriveOAuthService';
import {
  openGoogleCalendarEvent,
  downloadIcsFile
} from '../services/calendarService';
import {
  sendEmailNotification,
  buildWhatsAppUrl,
  normalizeWhatsAppPhone
} from '../services/notificationService';
import { exportMinuteToPdf } from '../services/pdfExportService';

interface ExportShareModalProps {
  minute: MeetingMinute | null;
  isOpen: boolean;
  onClose: () => void;
  onExportSuccess: (channel: string) => void;
  currentOrganization?: Organization;
  directories?: DirectoryItem[];
  onCreateDirectory?: (name: string) => void;
}

export const ExportShareModal: React.FC<ExportShareModalProps> = ({
  minute,
  isOpen,
  onClose,
  onExportSuccess,
  currentOrganization,
  directories = [],
  onCreateDirectory
}) => {
  const [selectedChannel, setSelectedChannel] = useState<'drive' | 'whatsapp' | 'email' | 'calendar'>('drive');
  const [previewTab, setPreviewTab] = useState<'whatsapp' | 'email'>('whatsapp');
  const [isExporting, setIsExporting] = useState(false);
  const [exportResult, setExportResult] = useState<{ success: boolean; message: string; fileUrl?: string } | null>(null);
  const [mailtoFallbackUrl, setMailtoFallbackUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Subfolder management in Google Drive
  const [selectedSubfolder, setSelectedSubfolder] = useState<string>(() => minute?.directory || 'Actas Generales');
  const [isAddingSubfolder, setIsAddingSubfolder] = useState(false);
  const [newSubfolderName, setNewSubfolderName] = useState('');
  const [isCreatingSubfolder, setIsCreatingSubfolder] = useState(false);

  const orgId = minute?.organizationId || currentOrganization?.id || 'org-redq';
  const orgName = currentOrganization?.name || 'Establecimiento Principal';
  const targetDriveAccount = currentOrganization?.driveAccount || getOrgDriveAccount(orgId);
  const hasWebhook = Boolean(currentOrganization?.driveWebhookUrl || getOrgDriveWebhookUrl(orgId));

  const [isConnectingGoogleModal, setIsConnectingGoogleModal] = useState(false);
  const [oauthConnected, setOauthConnected] = useState(() => isDriveOAuthConnected(orgId));
  const [activeOAuthEmail, setActiveOAuthEmail] = useState(() => getDriveOAuthAccount(orgId) || targetDriveAccount);

  useEffect(() => {
    setOauthConnected(isDriveOAuthConnected(orgId));
    setActiveOAuthEmail(getDriveOAuthAccount(orgId) || targetDriveAccount);
  }, [orgId, targetDriveAccount]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !minute) return null;

  const handleConnectGoogleInModal = async () => {
    setIsConnectingGoogleModal(true);
    try {
      const res = await connectGoogleDriveOAuth(orgId, targetDriveAccount);
      setIsConnectingGoogleModal(false);
      if (res.success) {
        setOauthConnected(true);
        setActiveOAuthEmail(res.email || targetDriveAccount);
      }
    } catch {
      setIsConnectingGoogleModal(false);
    }
  };

  const handleCreateSubfolderInModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubfolderName.trim()) return;
    const clean = newSubfolderName.trim();
    setIsCreatingSubfolder(true);
    try {
      await createDriveSubfolder(orgId, clean, orgName);
      if (onCreateDirectory) {
        onCreateDirectory(clean);
      }
      setSelectedSubfolder(clean);
      setNewSubfolderName('');
      setIsAddingSubfolder(false);
    } catch {
      if (onCreateDirectory) {
        onCreateDirectory(clean);
      }
      setSelectedSubfolder(clean);
      setNewSubfolderName('');
      setIsAddingSubfolder(false);
    } finally {
      setIsCreatingSubfolder(false);
    }
  };

  const handleExport = async () => {
    setIsExporting(true);
    setExportResult(null);

    if (selectedChannel === 'drive') {
      try {
        const res = await syncMinuteToGoogleDrive(minute, undefined, currentOrganization, selectedSubfolder);
        setIsExporting(false);
        setExportResult(res);
        if (res.success) {
          onExportSuccess(`Google Drive (${orgName})`);
        }
      } catch (err: unknown) {
        setIsExporting(false);
        const errMsg = err instanceof Error ? err.message : 'Error de comunicación';
        setExportResult({
          success: false,
          message: `No se pudo transferir el acta a Google Drive: ${errMsg}. Por favor verifica tu cuenta o reintenta.`,
          fileUrl: undefined
        });
      }
    } else if (selectedChannel === 'calendar') {
      setIsExporting(false);
      openGoogleCalendarEvent(minute, orgName);
      onExportSuccess('Google Calendar');
      onClose();
    } else if (selectedChannel === 'whatsapp') {
      const targetPhone = minute.attendees.find((a) => normalizeWhatsAppPhone(a.phone))?.phone;
      const waUrl = buildWhatsAppUrl({ phone: targetPhone, message: whatsappMessage });
      window.open(waUrl, '_blank', 'noopener,noreferrer');
      setIsExporting(false);
      setMailtoFallbackUrl(null);
      setExportResult({
        success: true,
        message: 'WhatsApp abierto con el mensaje pre-redactado del acta.',
      });
      onExportSuccess('WhatsApp Business');
    } else {
      const recipientEmails = Array.from(
        new Set(
          (minute.attendees || [])
            .map((a) => a.email?.trim())
            .filter((email): email is string => Boolean(email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))
        )
      );

      if (recipientEmails.length === 0) {
        setIsExporting(false);
        setMailtoFallbackUrl(null);
        setExportResult({
          success: false,
          message: 'No hay asistentes con correo electrónico válido en esta acta.',
        });
        return;
      }

      const res = await sendEmailNotification({
        to: recipientEmails,
        subject: emailSubject,
        text: emailBody,
        organizationName: orgName,
      });
      setIsExporting(false);

      if (res.ok && res.mode === 'mailto' && res.mailtoUrl) {
        setMailtoFallbackUrl(res.mailtoUrl);
        window.open(res.mailtoUrl, '_self');
        setExportResult({
          success: true,
          message: 'Servidor sin credenciales SMTP/Resend: se preparó el envío mediante tu cliente de correo local.',
        });
        onExportSuccess('Correo Institucional');
      } else if (res.ok) {
        setMailtoFallbackUrl(null);
        setExportResult({
          success: true,
          message: `Notificación enviada por correo a ${res.recipientsCount ?? recipientEmails.length} destinatario(s).`,
        });
        onExportSuccess('Correo Institucional');
      } else {
        setMailtoFallbackUrl(null);
        setExportResult({
          success: false,
          message: res.error || 'No se pudo enviar la notificación por correo.',
        });
      }
    }
  };

  const whatsappMessage = `📋 *Resumen PactaCloud: ${minute.title}*
🏢 Establecimiento: ${orgName}
📅 Fecha: ${minute.formattedDate}
📁 Carpeta: ${minute.directory}

🎯 *Objetivo:*
${minute.objectives || 'Revisión y acuerdos de sesión ejecutiva.'}

⚡ *Tareas y Compromisos:*
${
  minute.actionItems.length > 0
    ? minute.actionItems
        .map(
          (act) =>
            `• @${act.assignedTo ? act.assignedTo.name : 'Equipo'} - ${act.text} (${
              act.priority === 'High' ? 'Alta' : act.priority === 'Low' ? 'Baja' : 'Media'
            }) [Vence: ${act.dueDate || 'Sin fecha'}]`
        )
        .join('\n')
    : '• Todos los puntos y compromisos registrados en acta oficial.'
}

🔗 *Ver Documento Oficial en Google Drive de ${orgName}:*
https://drive.google.com/drive/u/0/my-drive`;

  const emailSubject = `[Acta Oficial] ${minute.title} - ${minute.formattedDate} (${orgName})`;
  const emailBody = `Estimado equipo de ${orgName},

Adjuntamos el acta de reunión correspondiente a la sesión "${minute.title}" celebrada el ${minute.formattedDate}.

--- RESUMEN DE PUNTOS TRATADOS ---
${minute.pointsTreated}

--- COMPROMISOS ACORDADOS ---
${
  minute.actionItems.length > 0
    ? minute.actionItems
        .map((a) => `- ${a.text} (Responsable: ${a.assignedTo ? a.assignedTo.name : 'Equipo'})`)
        .join('\n')
    : 'Sin tareas pendientes registradas.'
}

El documento formal y su respaldo han sido archivados en el Google Drive institucional de ${orgName} (${targetDriveAccount}).

Saludos cordiales,
Dirección de ${orgName}`;

  const handleCopy = () => {
    const textToCopy = previewTab === 'whatsapp' ? whatsappMessage : `${emailSubject}\n\n${emailBody}`;
    navigator.clipboard.writeText(textToCopy);
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 bg-slate-900/50 backdrop-blur-xs z-50 flex items-center justify-center p-4 animate-in fade-in"
    >
      <div className="bg-white rounded-3xl max-w-4xl w-full shadow-2xl border border-slate-100 overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
          <div className="flex items-center gap-3">
            <div
              className="w-10 h-10 rounded-2xl text-white flex items-center justify-center font-bold text-sm overflow-hidden shrink-0 shadow-2xs"
              style={{ backgroundColor: currentOrganization?.primaryColor || '#4f46e5' }}
            >
              {currentOrganization?.logoUrl ? (
                <img src={currentOrganization.logoUrl} alt={orgName} className="w-full h-full object-cover" />
              ) : (
                orgName.substring(0, 2).toUpperCase()
              )}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 id="export-modal-title" className="text-base font-bold text-slate-900">
                  Exportar y Sincronizar Acta
                </h2>
                <span
                  className="text-[10px] font-bold px-2 py-0.5 rounded-full text-white"
                  style={{ backgroundColor: currentOrganization?.primaryColor || '#4f46e5' }}
                >
                  {orgName}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                &quot;{minute.title}&quot; • {minute.formattedDate}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar modal de exportación"
            className="p-2 rounded-xl text-slate-500 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <span aria-hidden="true" className="material-symbols-outlined text-[20px]">close</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="p-6 overflow-y-auto custom-scrollbar flex-1 grid grid-cols-1 md:grid-cols-12 gap-6">
          {/* Left Column: Primary Sharing Options (Span 5) */}
          <div className="col-span-1 md:col-span-5 flex flex-col gap-3.5">
            {/* Google Drive Option */}
            <div
              onClick={() => setSelectedChannel('drive')}
              className={`bg-white rounded-2xl border p-4 relative overflow-hidden cursor-pointer transition-all ${
                selectedChannel === 'drive'
                  ? 'border-indigo-600 ring-2 ring-indigo-100 shadow-sm'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex justify-between items-start mb-2">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-indigo-50 flex items-center justify-center text-indigo-600">
                    <span className="material-symbols-outlined text-[18px]">add_to_drive</span>
                  </div>
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">Google Drive del Establecimiento</h3>
                    <p className="text-[10px] text-emerald-600 font-medium truncate max-w-[170px]">
                      Destino: {targetDriveAccount}
                    </p>
                  </div>
                </div>
                <span
                  className={`material-symbols-outlined text-[18px] ${
                    selectedChannel === 'drive'
                      ? 'text-indigo-600 material-symbols-fill'
                      : 'text-slate-300'
                  }`}
                >
                  {selectedChannel === 'drive' ? 'check_circle' : 'radio_button_unchecked'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 leading-relaxed mb-2">
                Crea automáticamente el Google Doc institucional en la unidad de <strong>{orgName}</strong>.
              </p>
              <div className="flex items-center gap-1.5 text-[10px] text-indigo-700 bg-indigo-50/80 px-2.5 py-1 rounded-lg">
                <span className="material-symbols-outlined text-[14px]">folder</span>
                <span className="truncate">Ruta: PactaCloud / {orgName} / {minute.directory}</span>
              </div>
            </div>

            {/* WhatsApp Option */}
            <div
              onClick={() => setSelectedChannel('whatsapp')}
              className={`bg-white rounded-2xl border p-4 relative overflow-hidden cursor-pointer transition-all ${
                selectedChannel === 'whatsapp'
                  ? 'border-emerald-600 ring-2 ring-emerald-100 shadow-sm'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex justify-between items-start mb-1">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-emerald-50 flex items-center justify-center text-emerald-600">
                    <span className="material-symbols-outlined text-[18px]">chat</span>
                  </div>
                  <h3 className="text-xs font-bold text-slate-900">WhatsApp Business</h3>
                </div>
                <span
                  className={`material-symbols-outlined text-[18px] ${
                    selectedChannel === 'whatsapp'
                      ? 'text-emerald-600 material-symbols-fill'
                      : 'text-slate-300'
                  }`}
                >
                  {selectedChannel === 'whatsapp' ? 'check_circle' : 'radio_button_unchecked'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Mensaje formateado con decisiones clave y tareas para el equipo de {orgName}.
              </p>
            </div>

            {/* Email Option */}
            <div
              onClick={() => setSelectedChannel('email')}
              className={`bg-white rounded-2xl border p-4 relative overflow-hidden cursor-pointer transition-all ${
                selectedChannel === 'email'
                  ? 'border-purple-600 ring-2 ring-purple-100 shadow-sm'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex justify-between items-start mb-1">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-purple-50 flex items-center justify-center text-purple-600">
                    <span className="material-symbols-outlined text-[18px]">mail</span>
                  </div>
                  <h3 className="text-xs font-bold text-slate-900">Correo Institucional</h3>
                </div>
                <span
                  className={`material-symbols-outlined text-[18px] ${
                    selectedChannel === 'email'
                      ? 'text-purple-600 material-symbols-fill'
                      : 'text-slate-300'
                  }`}
                >
                  {selectedChannel === 'email' ? 'check_circle' : 'radio_button_unchecked'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Distribución formal por email a todos los asistentes ({minute.attendees.length} destinatarios).
              </p>
            </div>

            {/* Google Calendar Option */}
            <div
              onClick={() => setSelectedChannel('calendar')}
              className={`bg-white rounded-2xl border p-4 relative overflow-hidden cursor-pointer transition-all ${
                selectedChannel === 'calendar'
                  ? 'border-amber-500 ring-2 ring-amber-100 shadow-sm'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="flex justify-between items-start mb-1">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-xl bg-amber-50 flex items-center justify-center text-amber-600">
                    <span className="material-symbols-outlined text-[18px]">calendar_month</span>
                  </div>
                  <h3 className="text-xs font-bold text-slate-900">Google Calendar & iCal</h3>
                </div>
                <span
                  className={`material-symbols-outlined text-[18px] ${
                    selectedChannel === 'calendar'
                      ? 'text-amber-500 material-symbols-fill'
                      : 'text-slate-300'
                  }`}
                >
                  {selectedChannel === 'calendar' ? 'check_circle' : 'radio_button_unchecked'}
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Agendar próxima sesión ({minute.nextSessionDate || minute.date}) e invitar automáticamente a los asistentes.
              </p>
            </div>
          </div>

          {/* Right Column: Dynamic Preview & Sync Configuration (Span 7) */}
          <div className="col-span-1 md:col-span-7 flex flex-col gap-4">
            {selectedChannel === 'drive' ? (
              <div className="bg-slate-50 rounded-2xl p-5 border border-slate-200/80 flex flex-col gap-4 h-full">
                <div className="flex justify-between items-center border-b border-slate-200 pb-3">
                  <div className="flex items-center gap-2">
                    {/* Google Drive SVG */}
                    <svg className="w-5 h-5 shrink-0" viewBox="0 0 87.3 78" xmlns="http://www.w3.org/2000/svg">
                      <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da"/>
                      <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44c-.8 1.4-1.2 2.95-1.2 4.5h27.5z" fill="#00ac47"/>
                      <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335"/>
                      <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d"/>
                      <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc"/>
                      <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00"/>
                    </svg>
                    <h4 className="text-xs font-bold text-slate-900">
                      Google Drive ({orgName})
                    </h4>
                  </div>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                    oauthConnected || hasWebhook
                      ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                      : 'bg-amber-100 text-amber-800 border-amber-200'
                  }`}>
                    {oauthConnected ? 'Conexión 1-Clic Activa' : hasWebhook ? 'Webhook Vinculado' : 'Sin Conectar'}
                  </span>
                </div>

                <div className="space-y-3 flex-1">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600 block mb-1">
                      Cuenta Google de Destino
                    </label>
                    <div className="flex items-center gap-2 p-2.5 rounded-xl bg-white border border-slate-200">
                      <span className="material-symbols-outlined text-slate-400 text-[18px]">account_circle</span>
                      <span className="text-xs font-bold text-slate-800">{activeOAuthEmail}</span>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-semibold text-slate-600 block">
                        Carpeta y Subcarpeta de Destino en Google Drive
                      </label>
                      <button
                        type="button"
                        onClick={() => setIsAddingSubfolder(!isAddingSubfolder)}
                        className="text-[11px] text-primary hover:underline font-semibold flex items-center gap-0.5"
                      >
                        <span className="material-symbols-outlined text-[13px]">{isAddingSubfolder ? 'close' : 'add'}</span>
                        <span>{isAddingSubfolder ? 'Cancelar' : 'Nueva Subcarpeta'}</span>
                      </button>
                    </div>

                    {isAddingSubfolder && (
                      <form onSubmit={handleCreateSubfolderInModal} className="flex gap-1.5 mb-2">
                        <input
                          type="text"
                          value={newSubfolderName}
                          onChange={(e) => setNewSubfolderName(e.target.value)}
                          placeholder="Nombre de subcarpeta en Drive..."
                          className="flex-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-primary shadow-sm"
                          autoFocus
                        />
                        <button
                          type="submit"
                          disabled={isCreatingSubfolder || !newSubfolderName.trim()}
                          className="px-3 py-1.5 bg-primary text-white text-xs font-semibold rounded-lg hover:bg-primary-hover disabled:opacity-50 flex items-center gap-1 shadow-sm"
                        >
                          {isCreatingSubfolder ? (
                            <span className="material-symbols-outlined animate-spin text-[14px]">progress_activity</span>
                          ) : (
                            <span className="material-symbols-outlined text-[14px]">check</span>
                          )}
                          <span>Crear</span>
                        </button>
                      </form>
                    )}

                    <div className="flex items-center gap-2 p-2 rounded-xl bg-white border border-slate-200 shadow-sm">
                      <span className="material-symbols-outlined text-amber-500 text-[18px]">folder</span>
                      <select
                        value={selectedSubfolder}
                        onChange={(e) => setSelectedSubfolder(e.target.value)}
                        className="flex-1 bg-transparent text-xs font-semibold text-slate-800 border-none focus:outline-none cursor-pointer"
                      >
                        {directories.map((dir) => (
                          <option key={dir.id} value={dir.name}>
                            {dir.name}
                          </option>
                        ))}
                        {directories.every((d) => d.name !== selectedSubfolder) && (
                          <option value={selectedSubfolder}>{selectedSubfolder}</option>
                        )}
                      </select>
                    </div>

                    <div className="mt-1 text-[10px] text-slate-500 flex items-center gap-1 px-1">
                      <span className="material-symbols-outlined text-[12px] text-slate-400">subdirectory_arrow_right</span>
                      <span className="truncate">Ruta en Drive: <strong>PactaCloud / {orgName}</strong> / <span className="text-primary font-bold">{selectedSubfolder}</span></span>
                    </div>
                  </div>

                  {oauthConnected ? (
                    <div className="p-3 bg-emerald-50/70 rounded-xl border border-emerald-200 text-xs text-emerald-900 space-y-1">
                      <div className="font-bold flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[16px] text-emerald-600">verified</span>
                        <span>Google Drive Vinculado con 1 Clic (OAuth 2.0):</span>
                      </div>
                      <p className="text-[11px] text-emerald-800 leading-relaxed">
                        El acta se archivará como un Google Doc oficial directamente en la cuenta <strong>{activeOAuthEmail}</strong> con membrete y compromisos completos.
                      </p>
                    </div>
                  ) : !hasWebhook ? (
                    <div className="p-3.5 bg-amber-50/80 rounded-xl border border-amber-200 text-xs text-amber-900 space-y-2.5">
                      <div className="font-bold flex items-center gap-1.5 text-amber-800">
                        <span className="material-symbols-outlined text-[16px] text-amber-600">info</span>
                        <span>Conecta tu Drive en 1 clic para exportar:</span>
                      </div>
                      <p className="text-[11px] text-amber-700 leading-relaxed">
                        No requieres configurar scripts ni webhooks. Puedes autorizar tu cuenta institucional directamente desde aquí:
                      </p>
                      <button
                        type="button"
                        onClick={handleConnectGoogleInModal}
                        disabled={isConnectingGoogleModal}
                        className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 hover:border-indigo-400 text-slate-800 text-xs font-bold flex items-center gap-2 cursor-pointer shadow-2xs hover:bg-slate-50 transition-all"
                      >
                        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"/>
                          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"/>
                        </svg>
                        <span>{isConnectingGoogleModal ? 'Conectando...' : 'Conectar con Google Drive'}</span>
                      </button>
                    </div>
                  ) : (
                    <div className="p-3 bg-emerald-50/70 rounded-xl border border-emerald-200 text-xs text-emerald-900 space-y-1">
                      <div className="font-bold flex items-center gap-1.5">
                        <span className="material-symbols-outlined text-[16px] text-emerald-600">verified</span>
                        <span>Canal de Guardado Verificado:</span>
                      </div>
                      <p className="text-[11px] text-emerald-800 leading-relaxed">
                        El acta se guardará en el Drive de <strong>{activeOAuthEmail}</strong> mediante el canal configurado.
                      </p>
                    </div>
                  )}

                  {exportResult && (
                    <div className={`p-3 rounded-xl border space-y-1.5 animate-in fade-in ${
                      exportResult.success ? 'bg-emerald-50 border-emerald-200' : 'bg-rose-50 border-rose-200'
                    }`}>
                      <div className={`flex items-center gap-1.5 text-xs font-bold ${
                        exportResult.success ? 'text-emerald-800' : 'text-rose-800'
                      }`}>
                        <span className={`material-symbols-outlined text-[18px] ${
                          exportResult.success ? 'text-emerald-600' : 'text-rose-600'
                        }`}>
                          {exportResult.success ? 'check_circle' : 'error'}
                        </span>
                        <span>{exportResult.message}</span>
                      </div>
                      {exportResult.fileUrl && (
                        <a
                          href={exportResult.fileUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] font-bold text-indigo-600 hover:text-indigo-800 hover:underline pt-0.5"
                        >
                          <span>Abrir archivo en Google Drive</span>
                          <span className="material-symbols-outlined text-[14px]">open_in_new</span>
                        </a>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : selectedChannel === 'calendar' ? (
              /* Calendar Preview and Action */
              <div className="bg-slate-50 rounded-2xl p-5 border border-slate-200/80 flex flex-col gap-4 h-full">
                <div className="flex justify-between items-center border-b border-slate-200 pb-3">
                  <div className="flex items-center gap-2">
                    <span className="material-symbols-outlined text-[20px] text-amber-600">event_available</span>
                    <h4 className="text-xs font-bold text-slate-900">
                      Google Calendar e iCal ({orgName})
                    </h4>
                  </div>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200">
                    {minute.nextSessionDate ? 'Próxima Sesión Definida' : 'Fecha de Acta'}
                  </span>
                </div>

                <div className="bg-white rounded-xl border border-slate-200 p-4 space-y-3 shadow-2xs">
                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block tracking-wider">Evento a Programar</span>
                    <h3 className="text-sm font-bold text-slate-900 pt-0.5">
                      Próxima Sesión: {minute.title} ({orgName})
                    </h3>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                      <span className="text-[10px] text-slate-400 block font-medium">Fecha</span>
                      <strong className="text-slate-800 text-xs">{minute.nextSessionDate || minute.date}</strong>
                    </div>
                    <div className="bg-slate-50 rounded-lg p-2.5 border border-slate-100">
                      <span className="text-[10px] text-slate-400 block font-medium">Hora de inicio</span>
                      <strong className="text-slate-800 text-xs">{minute.time || '10:00'} hrs</strong>
                    </div>
                  </div>

                  <div>
                    <span className="text-[10px] uppercase font-bold text-slate-400 block mb-1">
                      Invitaciones automáticas ({minute.attendees.filter(a => a.email && a.email.includes('@')).length} correos listos)
                    </span>
                    <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto custom-scrollbar">
                      {minute.attendees.map(a => (
                        <span
                          key={a.id}
                          className={`text-[10px] px-2 py-0.5 rounded-full flex items-center gap-1 border ${
                            a.email && a.email.includes('@')
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-slate-100 text-slate-500 border-slate-200'
                          }`}
                        >
                          <span className="material-symbols-outlined text-[10px]">
                            {a.email && a.email.includes('@') ? 'mail' : 'person'}
                          </span>
                          <span className="truncate max-w-[130px]">{a.name}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Direct Action Buttons */}
                <div className="flex flex-col gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      openGoogleCalendarEvent(minute, orgName);
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-amber-700 hover:bg-amber-800 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-sm cursor-pointer transition-all"
                  >
                    <span aria-hidden="true" className="material-symbols-outlined text-[18px]">calendar_month</span>
                    <span>Abrir y Agendar en Google Calendar</span>
                    <span aria-hidden="true" className="material-symbols-outlined text-[14px]">open_in_new</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => downloadIcsFile(minute, orgName)}
                    className="w-full py-2 px-4 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 font-bold text-xs flex items-center justify-center gap-2 cursor-pointer transition-all"
                  >
                    <span className="material-symbols-outlined text-[16px] text-slate-500">download</span>
                    <span>Descargar archivo .ics (Outlook, Apple, Google)</span>
                  </button>
                </div>
              </div>
            ) : (
              /* Message Preview for WhatsApp or Email */
              <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200 flex flex-col h-full">
                <div className="flex justify-between items-center mb-3 pb-2 border-b border-slate-200">
                  <div className="flex gap-2">
                    <button
                      onClick={() => setPreviewTab('whatsapp')}
                      className={`text-xs font-bold px-3 py-1 rounded-lg transition-colors cursor-pointer ${
                        previewTab === 'whatsapp'
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      WhatsApp
                    </button>
                    <button
                      onClick={() => setPreviewTab('email')}
                      className={`text-xs font-bold px-3 py-1 rounded-lg transition-colors cursor-pointer ${
                        previewTab === 'email'
                          ? 'bg-purple-600 text-white'
                          : 'text-slate-600 hover:bg-slate-200'
                      }`}
                    >
                      Correo
                    </button>
                  </div>
                  <button
                    onClick={handleCopy}
                    className="text-xs text-indigo-600 hover:text-indigo-700 font-semibold flex items-center gap-1 cursor-pointer bg-white px-2.5 py-1 rounded-lg border border-slate-200 shadow-2xs"
                  >
                    <span className="material-symbols-outlined text-[15px]">
                      {copied ? 'check' : 'content_copy'}
                    </span>
                    <span>{copied ? '¡Copiado!' : 'Copiar'}</span>
                  </button>
                </div>

                <div className="flex-1 bg-white p-3.5 rounded-xl border border-slate-200 text-xs font-mono whitespace-pre-wrap overflow-y-auto custom-scrollbar text-slate-800 leading-relaxed max-h-[260px]">
                  {previewTab === 'whatsapp' ? whatsappMessage : `${emailSubject}\n\n${emailBody}`}
                </div>

                {exportResult && (
                  <div
                    className={`mt-3 p-3 rounded-xl border space-y-1.5 ${
                      exportResult.success ? 'bg-emerald-50 border-emerald-200' : 'bg-rose-50 border-rose-200'
                    }`}
                  >
                    <p className={`text-xs font-bold ${exportResult.success ? 'text-emerald-800' : 'text-rose-800'}`}>
                      {exportResult.message}
                    </p>
                    {mailtoFallbackUrl && (
                      <a
                        href={mailtoFallbackUrl}
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-indigo-700 hover:text-indigo-900 underline"
                      >
                        <span className="material-symbols-outlined text-[15px]">mail</span>
                        <span>Abrir cliente de correo (mailto:)</span>
                      </a>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-slate-100 bg-slate-50/50 flex flex-col sm:flex-row justify-between items-center gap-3">
          <span className="text-xs text-slate-500">
            Establecimiento: <strong className="text-slate-800">{orgName}</strong> ({targetDriveAccount})
          </span>

          <div className="flex items-center gap-2 flex-wrap justify-end">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer"
            >
              Cerrar
            </button>
            <button
              type="button"
              onClick={() => exportMinuteToPdf(minute, currentOrganization)}
              className="px-4 py-2 text-xs font-bold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer"
              title="Generar documento PDF oficial con membrete y firmas"
            >
              <span aria-hidden="true" className="material-symbols-outlined text-[16px] text-rose-600">picture_as_pdf</span>
              <span>PDF Oficial</span>
            </button>
            <button
              onClick={handleExport}
              disabled={isExporting}
              className={`px-5 py-2 text-xs font-bold text-white rounded-xl shadow-md transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                selectedChannel === 'calendar'
                  ? 'bg-amber-700 hover:bg-amber-800 shadow-amber-100'
                  : 'bg-indigo-600 hover:bg-indigo-700 shadow-indigo-100'
              }`}
            >
              <span className={`material-symbols-outlined text-[16px] ${isExporting ? 'animate-spin' : ''}`}>
                {isExporting
                  ? 'progress_activity'
                  : selectedChannel === 'drive'
                  ? 'cloud_upload'
                  : selectedChannel === 'calendar'
                  ? 'calendar_month'
                  : 'send'}
              </span>
              <span>
                {isExporting
                  ? 'Guardando...'
                  : selectedChannel === 'drive'
                  ? `Guardar en Drive de ${orgName}`
                  : selectedChannel === 'calendar'
                  ? 'Abrir en Google Calendar'
                  : 'Enviar Notificación'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
