/**
 * SmartNotes - Gestor de Notas y Tareas con Google Drive (v9.1)
 * Sincronización oficial con Google Drive API v3 (OAuth 2.0 / GIS).
 * Acceso privado y seguro desde PC y Móvil.
 */

const GOOGLE_CLIENT_ID = '271897859589-s3qq098gbqn4kct6csmofn3psprqqac6.apps.googleusercontent.com';
const DRIVE_FOLDER_NAME = 'SmartNotes';

const STORAGE_KEY_THEME = 'speckit_theme_v1';
const STORAGE_KEY_CARD_SIZE = 'speckit_card_size_v1';
const STORAGE_KEY_TEXT_SCALE = 'speckit_text_scale_v1';
const STORAGE_KEY_VIEW_MODE = 'speckit_view_mode_v1';

const GRID_MIN_CARD_SIZE = { width: 240, height: 98 };
const DEFAULT_CARD_SIZE = { width: 240, height: 98 };

const DEFAULT_CATEGORIES = [
  { id: 'trabajo', name: 'Trabajo', color: '#38bdf8' },
  { id: 'urgente', name: 'Urgente', color: '#f87171' },
  { id: 'personal', name: 'Personal', color: '#34d399' },
  { id: 'general', name: 'General', color: '#c084fc' }
];

const INITIAL_SEED_NOTES = [
  {
    id: 'seed-01',
    title: 'Definir especificaciones con Spec Kit',
    content: 'Revisar la metodología SDD y estructurar el proyecto en fases: spec, plan, tasks e implement.',
    category: 'Trabajo',
    due_date: new Date(Date.now() + 86400000 * 3).toISOString().split('T')[0],
    is_completed: true,
    created_at: new Date(Date.now() - 3600000 * 4).toISOString()
  },
  {
    id: 'seed-02',
    title: 'Revisar entrega de arquitectura',
    content: 'Validar criterios de aceptación SC-001 a SC-003 antes de pasar a producción.',
    category: 'Urgente',
    due_date: new Date(Date.now() - 86400000).toISOString().split('T')[0],
    is_completed: false,
    created_at: new Date(Date.now() - 3600000 * 2).toISOString()
  },
  {
    id: 'seed-03',
    title: 'Comprar café y organizar el escritorio',
    content: 'Despejar el espacio de trabajo para la sesión de desarrollo.',
    category: 'Personal',
    due_date: '',
    is_completed: false,
    created_at: new Date(Date.now() - 3600000).toISOString()
  }
];

class StorageService {
  static getTheme() {
    return localStorage.getItem(STORAGE_KEY_THEME) || 'dark';
  }

  static setTheme(theme) {
    localStorage.setItem(STORAGE_KEY_THEME, theme);
  }

  static loadCardSize() {
    try {
      const data = localStorage.getItem(STORAGE_KEY_CARD_SIZE);
      if (data) {
        const parsed = JSON.parse(data);
        if (parsed.width && parsed.height) {
          if (parsed.height === 240) return { ...DEFAULT_CARD_SIZE };
          return parsed;
        }
      }
    } catch {}
    return { ...DEFAULT_CARD_SIZE };
  }

  static saveCardSize(size) {
    localStorage.setItem(STORAGE_KEY_CARD_SIZE, JSON.stringify(size));
  }

  static resetCardSize() {
    localStorage.removeItem(STORAGE_KEY_CARD_SIZE);
  }

  static loadTextScale() {
    return localStorage.getItem(STORAGE_KEY_TEXT_SCALE) || '1';
  }

  static saveTextScale(scale) {
    localStorage.setItem(STORAGE_KEY_TEXT_SCALE, scale);
  }

  static loadViewMode() {
    return localStorage.getItem(STORAGE_KEY_VIEW_MODE) || 'grid';
  }

  static saveViewMode(mode) {
    localStorage.setItem(STORAGE_KEY_VIEW_MODE, mode);
  }
}

// --- Aplicación Principal ---
class NotesApp {
  constructor() {
    this.notes = [];
    this.categories = [...DEFAULT_CATEGORIES];
    this.activeCategoryFilter = 'all'; // all o nombre de la categoría
    this.statusFilter = 'all'; // all, pending, completed, overdue
    this.searchQuery = '';
    this.currentSort = 'newest';
    this.cardSize = StorageService.loadCardSize();
    this.textScale = StorageService.loadTextScale();
    this.viewMode = StorageService.loadViewMode();

    // Google Drive Cloud Sync y Persistencia
    this.googleClientId = GOOGLE_CLIENT_ID;
    this.driveAccessToken = null;
    this.driveTokenClient = null;
    this.driveFileId = localStorage.getItem('smartnotes_gdrive_file_id') || null;
    this.driveUser = null;
    this.driveSaveTimeout = null;
    this.tauriRefreshTimer = null;
    this.isRestoringDesktopSession = false;
    this.isDesktopOfflineCache = false;
    this.editingCategoryId = null;

    // Restauración inmediata desde caché local para que al abrir la app nunca se vea vacía
    if (localStorage.getItem('smartnotes_gdrive_connected') === 'true') {
      try {
        let cachedNotes = localStorage.getItem('smartnotes_cached_notes');
        if (!cachedNotes) {
          // Intentar rescatar de la última copia de seguridad local en caso de purga o fallo previo
          const backup = localStorage.getItem('smartnotes_backup_latest');
          if (backup) {
            const parsedBackup = JSON.parse(backup);
            if (parsedBackup && Array.isArray(parsedBackup.notes) && parsedBackup.notes.length) {
              cachedNotes = JSON.stringify(parsedBackup.notes);
            }
          }
        }
        if (cachedNotes) {
          const parsed = JSON.parse(cachedNotes);
          if (Array.isArray(parsed)) this.notes = parsed;
        }
        const cachedCats = localStorage.getItem('smartnotes_cached_categories');
        if (cachedCats) {
          const parsedCats = JSON.parse(cachedCats);
          if (Array.isArray(parsedCats) && parsedCats.length) this.categories = parsedCats;
        }
        const cachedUser = localStorage.getItem('smartnotes_gdrive_user');
        if (cachedUser) {
          this.driveUser = JSON.parse(cachedUser);
        }
      } catch (e) {
        console.warn('Error leyendo caché local de SmartNotes:', e);
      }
    }

    this.cacheElements();
    this.initTheme();
    this.initCardSizeAndTextScale();
    this.initViewMode();
    this.populateCategoryOptions();
    this.renderSidebarCategories();
    this.bindEvents();
    this.initTooltips();
    this.initGoogleDrive();
    this.initPWA();
    this.refreshFavicon();
    this.render();
  }

  cacheElements() {
    // Sidebar & Layout
    this.sidebar = document.getElementById('sidebar');
    this.sidebarBackdrop = document.getElementById('sidebarBackdrop');
    this.mobileMenuBtn = document.getElementById('mobileMenuBtn');
    this.mobileCloseSidebarBtn = document.getElementById('mobileCloseSidebarBtn');
    this.sidebarCategoryList = document.getElementById('sidebarCategoryList');
    this.navItems = document.querySelectorAll('.nav-item');

    // Contenido Principal
    this.notesGrid = document.getElementById('notesGrid');
    this.newNoteSection = document.getElementById('newNoteSection');
    this.toggleFormBtn = document.getElementById('toggleFormBtn');
    this.toggleFormBtnText = document.getElementById('toggleFormBtnText');
    this.topbarNewNoteBtn = document.getElementById('topbarNewNoteBtn');
    this.fabNewNoteBtn = document.getElementById('fabNewNoteBtn');
    this.closeFormBtn = document.getElementById('closeFormBtn');
    this.newNoteForm = document.getElementById('newNoteForm');
    this.noteTitleInput = document.getElementById('noteTitle');
    this.noteContentInput = document.getElementById('noteContent');
    this.noteCategorySelect = document.getElementById('noteCategory');
    this.noteDueDateInput = document.getElementById('noteDueDate');
    this.searchInput = document.getElementById('searchInput');
    this.sortSelect = document.getElementById('sortSelect');
    this.textSizeSelect = document.getElementById('textSizeSelect');
    this.resetCardSizeBtn = document.getElementById('resetCardSizeBtn');
    this.viewToggleBtn = document.getElementById('viewToggleBtn');
    this.viewIconList = document.getElementById('viewIconList');
    this.viewIconGrid = document.getElementById('viewIconGrid');
    this.viewToggleLabel = document.getElementById('viewToggleLabel');
    this.currentFilterTitle = document.getElementById('currentFilterTitle');
    this.currentFilterCount = document.getElementById('currentFilterCount');

    // Métricas
    this.totalNotesEl = document.getElementById('totalNotes');
    this.pendingNotesEl = document.getElementById('pendingNotes');
    this.completedNotesEl = document.getElementById('completedNotes');
    this.overdueNotesEl = document.getElementById('overdueNotes');

    // Tema
    this.themeToggleBtn = document.getElementById('themeToggleBtn');
    this.themeIcon = document.getElementById('themeIcon');
    this.themeLabel = document.getElementById('themeLabel');

    // Modal Detalle
    this.detailModal = document.getElementById('detailModal');
    this.detailTitle = document.getElementById('detailTitle');
    this.detailMetaRow = document.getElementById('detailMetaRow');
    this.detailContent = document.getElementById('detailContent');
    this.detailCreatedAt = document.getElementById('detailCreatedAt');
    this.closeDetailModalBtn = document.getElementById('closeDetailModalBtn');
    this.closeDetailBtn = document.getElementById('closeDetailBtn');
    this.editFromDetailBtn = document.getElementById('editFromDetailBtn');
    this.currentDetailNoteId = null;

    // Modales Editar y Categoría
    this.editModal = document.getElementById('editModal');
    this.editNoteForm = document.getElementById('editNoteForm');
    this.editNoteId = document.getElementById('editNoteId');
    this.editNoteTitle = document.getElementById('editNoteTitle');
    this.editNoteContent = document.getElementById('editNoteContent');
    this.editNoteCategory = document.getElementById('editNoteCategory');
    this.editNoteDueDate = document.getElementById('editNoteDueDate');
    this.closeEditModalBtn = document.getElementById('closeEditModalBtn');
    this.cancelEditBtn = document.getElementById('cancelEditBtn');

    this.categoryModal = document.getElementById('categoryModal');
    this.categoryListContainer = document.getElementById('categoryListContainer');
    this.newCategoryForm = document.getElementById('newCategoryForm');
    this.newCategoryName = document.getElementById('newCategoryName');
    this.newCategoryColor = document.getElementById('newCategoryColor');
    this.openCategoryModalBtn = document.getElementById('openCategoryModalBtn');
    this.closeCategoryModalBtn = document.getElementById('closeCategoryModalBtn');
    this.cancelCategoryBtn = document.getElementById('cancelCategoryBtn');

    // Sincronización Nube Google Drive
    this.connectDriveBtn = document.getElementById('connectDriveBtn');
    this.connectDriveBtnLabel = document.getElementById('connectDriveBtnLabel');
    this.disconnectDriveBtn = document.getElementById('disconnectDriveBtn');
    this.driveConnectedActions = document.getElementById('driveConnectedActions');
    this.manualSyncBtn = document.getElementById('manualSyncBtn');
    this.openRecoveryBtn = document.getElementById('openRecoveryBtn');
    this.topbarSyncBtn = document.getElementById('topbarSyncBtn');
    this.topbarSyncIcon = document.getElementById('topbarSyncIcon');
    this.topbarSyncBadge = document.getElementById('topbarSyncBadge');
    this.syncDot = document.getElementById('syncDot');
    this.syncStatusText = document.getElementById('syncStatusText');
    this.syncFolderText = document.getElementById('syncFolderText');

    // Modal de Recuperación e Historial
    this.recoveryModal = document.getElementById('recoveryModal');
    this.recoveryListContainer = document.getElementById('recoveryListContainer');
    this.closeRecoveryModalBtn = document.getElementById('closeRecoveryModalBtn');
    this.cancelRecoveryBtn = document.getElementById('cancelRecoveryBtn');

    // Modal de Diálogo Personalizado (Reemplazo estético de alert y confirm)
    this.customDialogModal = document.getElementById('customDialogModal');
    this.dialogIcon = document.getElementById('dialogIcon');
    this.dialogTitle = document.getElementById('dialogTitle');
    this.dialogMessage = document.getElementById('dialogMessage');
    this.dialogCloseBtn = document.getElementById('dialogCloseBtn');
    this.dialogCancelBtn = document.getElementById('dialogCancelBtn');
    this.dialogConfirmBtn = document.getElementById('dialogConfirmBtn');
  }

  /**
   * Muestra un diálogo informativo o de aviso estilizado con la estética de la app.
   * @param {Object} options
   * @param {string} options.title - Título del diálogo
   * @param {string} options.message - Mensaje explicativo
   * @param {string} [options.icon='🔔'] - Icono emoji o distintivo
   * @param {string} [options.confirmText='Aceptar'] - Texto del botón
   * @returns {Promise<void>}
   */
  showAlert({ title = 'Aviso', message = '', icon = '🔔', confirmText = 'Aceptar', onConfirmAction = null } = {}) {
    return new Promise((resolve) => {
      this.dialogIcon.textContent = icon;
      this.dialogTitle.textContent = title;
      this.dialogMessage.textContent = message;
      this.dialogConfirmBtn.textContent = confirmText;
      this.dialogConfirmBtn.className = 'btn';
      this.dialogCancelBtn.style.display = 'none';
      this.dialogCloseBtn.style.display = 'block';

      this.customDialogModal.classList.add('active');
      this.customDialogModal.setAttribute('aria-hidden', 'false');
      this.dialogConfirmBtn.focus();

      let resolved = false;
      const cleanup = () => {
        if (resolved) return;
        resolved = true;
        this.customDialogModal.classList.remove('active');
        this.customDialogModal.setAttribute('aria-hidden', 'true');
        this.dialogConfirmBtn.removeEventListener('click', onConfirm);
        this.dialogCloseBtn.removeEventListener('click', onConfirm);
        this.customDialogModal.removeEventListener('click', onBackdrop);
        window.removeEventListener('keydown', onKey);
        resolve();
      };

      const onConfirm = () => {
        cleanup();
        if (typeof onConfirmAction === 'function') {
          try {
            onConfirmAction();
          } catch (e) {
            console.error('Error en onConfirmAction:', e);
          }
        }
      };
      const onBackdrop = (e) => {
        if (e.target === this.customDialogModal) cleanup();
      };
      const onKey = (e) => {
        if (e.key === 'Escape' || e.key === 'Enter') {
          e.preventDefault();
          cleanup();
        }
      };

      this.dialogConfirmBtn.addEventListener('click', onConfirm);
      this.dialogCloseBtn.addEventListener('click', onConfirm);
      this.customDialogModal.addEventListener('click', onBackdrop);
      window.addEventListener('keydown', onKey);
    });
  }

  /**
   * Muestra un diálogo de confirmación interactivo estilizado con la estética de la app.
   * @param {Object} options
   * @param {string} options.title - Título del diálogo
   * @param {string} options.message - Pregunta o confirmación
   * @param {string} [options.icon='❓'] - Icono emoji
   * @param {string} [options.confirmText='Aceptar'] - Texto del botón principal
   * @param {string} [options.cancelText='Cancelar'] - Texto del botón cancelar
   * @param {boolean} [options.isDanger=false] - Si la acción es destructiva
   * @returns {Promise<boolean>}
   */
  showConfirm({
    title = 'Confirmación',
    message = '',
    icon = '❓',
    confirmText = 'Aceptar',
    cancelText = 'Cancelar',
    isDanger = false
  } = {}) {
    return new Promise((resolve) => {
      this.dialogIcon.textContent = icon;
      this.dialogTitle.textContent = title;
      this.dialogMessage.textContent = message;
      this.dialogConfirmBtn.textContent = confirmText;
      this.dialogConfirmBtn.className = isDanger ? 'btn-danger' : 'btn';
      this.dialogCancelBtn.textContent = cancelText;
      this.dialogCancelBtn.style.display = 'block';
      this.dialogCloseBtn.style.display = 'block';

      this.customDialogModal.classList.add('active');
      this.customDialogModal.setAttribute('aria-hidden', 'false');

      // Foco predeterminado accesible
      if (isDanger) {
        this.dialogCancelBtn.focus();
      } else {
        this.dialogConfirmBtn.focus();
      }

      let resolved = false;
      const cleanup = (value) => {
        if (resolved) return;
        resolved = true;
        this.customDialogModal.classList.remove('active');
        this.customDialogModal.setAttribute('aria-hidden', 'true');
        this.dialogConfirmBtn.removeEventListener('click', onConfirm);
        this.dialogCancelBtn.removeEventListener('click', onCancel);
        this.dialogCloseBtn.removeEventListener('click', onCancel);
        this.customDialogModal.removeEventListener('click', onBackdrop);
        window.removeEventListener('keydown', onKey);
        resolve(value);
      };

      const onConfirm = () => cleanup(true);
      const onCancel = () => cleanup(false);
      const onBackdrop = (e) => {
        if (e.target === this.customDialogModal) cleanup(false);
      };
      const onKey = (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          cleanup(false);
        } else if (e.key === 'Enter') {
          e.preventDefault();
          if (document.activeElement === this.dialogCancelBtn) {
            cleanup(false);
          } else {
            cleanup(true);
          }
        }
      };

      this.dialogConfirmBtn.addEventListener('click', onConfirm);
      this.dialogCancelBtn.addEventListener('click', onCancel);
      this.dialogCloseBtn.addEventListener('click', onCancel);
      this.customDialogModal.addEventListener('click', onBackdrop);
      window.addEventListener('keydown', onKey);
    });
  }

  initTheme() {
    const currentTheme = StorageService.getTheme();
    const isLight = currentTheme === 'light';
    if (isLight) {
      document.body.classList.add('light-theme');
    } else {
      document.body.classList.remove('light-theme');
    }
    const icon = isLight ? '☀️' : '🌙';
    const nextTip = isLight ? 'Cambiar a Modo Oscuro' : 'Cambiar a Modo Claro';
    if (this.themeIcon) this.themeIcon.textContent = icon;
    if (this.themeLabel) this.themeLabel.textContent = isLight ? 'Modo Claro' : 'Modo Oscuro';
    if (this.themeToggleBtn) {
      this.themeToggleBtn.title = nextTip;
      this.themeToggleBtn.setAttribute('data-tooltip', nextTip);
      this.themeToggleBtn.setAttribute('aria-label', nextTip);
    }
  }

  toggleTheme() {
    const isLight = document.body.classList.toggle('light-theme');
    const newTheme = isLight ? 'light' : 'dark';
    StorageService.setTheme(newTheme);
    const icon = isLight ? '☀️' : '🌙';
    const nextTip = isLight ? 'Cambiar a Modo Oscuro' : 'Cambiar a Modo Claro';
    if (this.themeIcon) this.themeIcon.textContent = icon;
    if (this.themeLabel) this.themeLabel.textContent = isLight ? 'Modo Claro' : 'Modo Oscuro';
    if (this.themeToggleBtn) {
      this.themeToggleBtn.title = nextTip;
      this.themeToggleBtn.setAttribute('data-tooltip', nextTip);
      this.themeToggleBtn.setAttribute('aria-label', nextTip);
    }
  }

  initViewMode() {
    this.applyViewMode();
  }

  toggleViewMode() {
    this.viewMode = this.viewMode === 'grid' ? 'list' : 'grid';
    StorageService.saveViewMode(this.viewMode);

    // Al volver a la vista cuadrícula, las tarjetas deben volver al tamaño mínimo ya decidido (98px de alto, 240px de ancho)
    if (this.viewMode === 'grid') {
      this.applyCardSize(GRID_MIN_CARD_SIZE.width, GRID_MIN_CARD_SIZE.height);
      StorageService.saveCardSize(GRID_MIN_CARD_SIZE);
    }

    this.applyViewMode();
  }

  applyViewMode() {
    const isList = this.viewMode === 'list';
    if (this.notesGrid) {
      this.notesGrid.classList.toggle('view-list', isList);
      this.notesGrid.classList.toggle('view-grid', !isList);
    }
    document.body.classList.toggle('is-view-list', isList);
    document.body.classList.toggle('is-view-grid', !isList);

    if (this.viewToggleBtn) {
      this.viewToggleBtn.title = isList 
        ? 'Cambiar a vista de cuadrícula' 
        : 'Cambiar a vista de lista (una tarea por línea)';
    }
    if (this.viewIconList) this.viewIconList.style.display = isList ? 'none' : 'inline-block';
    if (this.viewIconGrid) this.viewIconGrid.style.display = isList ? 'inline-block' : 'none';
    if (this.viewToggleLabel) this.viewToggleLabel.textContent = isList ? 'Vista Cuadrícula' : 'Vista Lista';

    // En vista lista, el botón de restablecer tamaño nunca debe mostrarse
    this.updateCardSizeResetButton();
  }

  initCardSizeAndTextScale() {
    this.applyCardSize(this.cardSize.width, this.cardSize.height);
    this.applyTextScale(this.textScale);
  }

  applyCardSize(width, height) {
    const wasSingleRow = !!this.isSingleRow;
    this.cardSize = { width, height };
    document.documentElement.style.setProperty('--card-min-width', `${width}px`);
    document.documentElement.style.setProperty('--card-height', `${height}px`);
    this.checkSingleRowLayout(wasSingleRow);
    this.updateCardSizeResetButton();
  }

  checkSingleRowLayout(wasSingleRow = false) {
    if (!this.notesGrid) return;
    const gridWidth = this.notesGrid.clientWidth;
    if (!gridWidth) return;
    const gap = 8; // 0.5rem
    const cols = Math.floor((gridWidth + gap) / (this.cardSize.width + gap));
    const isSingleRow = cols <= 1;

    // Si transiciona a fila única y la altura era la de tarjeta estándar, ajustar a fila compacta
    if (isSingleRow && !wasSingleRow && this.cardSize.height >= 140) {
      this.prevCardHeight = this.cardSize.height;
      this.cardSize.height = 56;
      document.documentElement.style.setProperty('--card-height', '56px');
    } else if (!isSingleRow && wasSingleRow && this.cardSize.height <= 80) {
      const restoredH = this.prevCardHeight || DEFAULT_CARD_SIZE.height;
      this.cardSize.height = restoredH;
      document.documentElement.style.setProperty('--card-height', `${restoredH}px`);
    }

    this.isSingleRow = isSingleRow;
    this.notesGrid.classList.toggle('is-single-row', isSingleRow);

    const isMultilineText = isSingleRow && this.cardSize.height > 58;
    this.notesGrid.classList.toggle('multiline-text', isMultilineText);
  }

  applyTextScale(scale) {
    this.textScale = scale;
    document.documentElement.style.setProperty('--text-scale', scale);
    if (this.textSizeSelect) {
      this.textSizeSelect.value = scale;
    }
  }

  updateCardSizeResetButton() {
    if (!this.resetCardSizeBtn) return;
    // En vista lista nunca debe mostrarse el botón de restablecer tamaño
    if (this.viewMode === 'list') {
      this.resetCardSizeBtn.style.display = 'none';
      return;
    }
    const isCustom = this.cardSize.width !== DEFAULT_CARD_SIZE.width || this.cardSize.height !== DEFAULT_CARD_SIZE.height;
    this.resetCardSizeBtn.style.display = isCustom ? 'inline-flex' : 'none';
    if (isCustom) {
      this.resetCardSizeBtn.innerHTML = `<span>↺</span> Restablecer tamaño (${this.cardSize.width}×${this.cardSize.height}px)`;
    }
  }

  startResizingCards(e, card) {
    // En vista lista no se permite cambiar el tamaño de las fichas
    if (this.viewMode === 'list') return;

    const rect = card.getBoundingClientRect();
    const startX = e.clientX;
    const startY = e.clientY;
    const startWidth = rect.width;
    const startHeight = rect.height;

    document.body.classList.add('is-resizing-cards');

    const onPointerMove = (moveEvt) => {
      const deltaX = moveEvt.clientX - startX;
      const deltaY = moveEvt.clientY - startY;

      // En modo cuadrícula: altura mínima 96px (tarjeta compacta ceñida sin blancos sobrantes)
      const minH = 96;
      const maxH = 600;
      const minW = 210;
      const maxW = 750;

      const newWidth = Math.round(Math.max(minW, Math.min(maxW, startWidth + deltaX)));
      const newHeight = Math.round(Math.max(minH, Math.min(maxH, startHeight + deltaY)));

      this.applyCardSize(newWidth, newHeight);
    };

    const onPointerUp = () => {
      document.body.classList.remove('is-resizing-cards');
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);

      StorageService.saveCardSize(this.cardSize);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  }

  // --- Sistema Moderno de Tooltips Flotantes (Reemplaza los tooltips antiguos del navegador) ---
  initTooltips() {
    this.tooltipEl = document.getElementById('appTooltip');
    if (!this.tooltipEl) return;

    let showTimeout = null;
    let currentTarget = null;

    const showTooltip = (el) => {
      const text = el.getAttribute('data-tooltip') || el.getAttribute('title');
      if (!text || !text.trim()) return;

      // Transferir y eliminar title nativo inmediatamente para silenciar el tooltip del OS
      if (el.hasAttribute('title')) {
        el.setAttribute('data-tooltip', text);
        el.removeAttribute('title');
      }

      this.tooltipEl.textContent = text;
      this.tooltipEl.classList.remove('visible');

      const rect = el.getBoundingClientRect();
      const tooltipRect = this.tooltipEl.getBoundingClientRect();

      let top = rect.top - tooltipRect.height - 7;
      if (top < 6) {
        top = rect.bottom + 7;
      }

      let left = rect.left + rect.width / 2 - tooltipRect.width / 2;
      left = Math.max(8, Math.min(window.innerWidth - tooltipRect.width - 8, left));

      this.tooltipEl.style.top = `${Math.round(top)}px`;
      this.tooltipEl.style.left = `${Math.round(left)}px`;
      this.tooltipEl.classList.add('visible');
    };

    const hideTooltip = () => {
      clearTimeout(showTimeout);
      currentTarget = null;
      if (this.tooltipEl) {
        this.tooltipEl.classList.remove('visible');
      }
    };

    document.addEventListener('mouseover', (e) => {
      const target = e.target.closest('[data-tooltip], [title]');
      if (!target || target === this.tooltipEl) return;

      if (target.hasAttribute('title')) {
        const titleText = target.getAttribute('title');
        target.setAttribute('data-tooltip', titleText);
        target.removeAttribute('title');
      }

      currentTarget = target;
      clearTimeout(showTimeout);
      showTimeout = setTimeout(() => {
        if (currentTarget === target) {
          showTooltip(target);
        }
      }, 70);
    }, true);

    document.addEventListener('mouseout', (e) => {
      const target = e.target.closest('[data-tooltip]');
      if (target && target === currentTarget) {
        hideTooltip();
      }
    }, true);

    document.addEventListener('mousedown', hideTooltip, true);
    window.addEventListener('scroll', hideTooltip, true);
  }

  toggleForm(forceState = null) {
    const isOpen = forceState !== null ? forceState : !this.newNoteSection.classList.contains('open');
    if (isOpen) {
      this.newNoteSection.classList.add('open');
      if (this.toggleFormBtnText) this.toggleFormBtnText.textContent = 'Cerrar Form';
      if (this.fabNewNoteBtn) {
        this.fabNewNoteBtn.classList.add('is-open');
        this.fabNewNoteBtn.title = 'Cerrar formulario de nota';
        this.fabNewNoteBtn.setAttribute('aria-label', 'Cerrar formulario de nota');
      }
      if (this.sidebar.classList.contains('open')) {
        this.toggleSidebar(false);
      }
      setTimeout(() => {
        this.newNoteSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
        if (this.noteTitleInput) this.noteTitleInput.focus();
      }, 50);
    } else {
      this.newNoteSection.classList.remove('open');
      if (this.toggleFormBtnText) this.toggleFormBtnText.textContent = 'Nueva Nota';
      if (this.fabNewNoteBtn) {
        this.fabNewNoteBtn.classList.remove('is-open');
        this.fabNewNoteBtn.title = 'Crear nueva nota';
        this.fabNewNoteBtn.setAttribute('aria-label', 'Crear nueva nota');
      }
    }
  }

  toggleSidebar(open = null) {
    const shouldOpen = open !== null ? open : !this.sidebar.classList.contains('open');
    if (shouldOpen) {
      this.sidebar.classList.add('open');
      this.sidebarBackdrop.classList.add('active');
    } else {
      this.sidebar.classList.remove('open');
      this.sidebarBackdrop.classList.remove('active');
    }
  }

  populateCategoryOptions() {
    const createOptions = () =>
      this.categories
        .map((c) => `<option value="${this.escapeHTML(c.name)}">${this.escapeHTML(c.name)}</option>`)
        .join('');

    this.noteCategorySelect.innerHTML = createOptions();
    this.editNoteCategory.innerHTML = createOptions();
  }

  renderSidebarCategories() {
    if (!this.sidebarCategoryList) return;

    const isAllActive = this.activeCategoryFilter === 'all';
    const allItem = `
      <button class="cat-item ${isAllActive ? 'active' : ''}" data-category="all" title="Ver todas las categorías">
        <span class="nav-label-wrap">
          <span>📁</span>
          <span>Todas las categorías</span>
        </span>
        <span class="nav-badge">${this.notes.length}</span>
      </button>
    `;

    const catItems = this.categories
      .map((c) => {
        const count = this.notes.filter((n) => n.category.toLowerCase() === c.name.toLowerCase()).length;
        const isActive = this.activeCategoryFilter.toLowerCase() === c.name.toLowerCase() ? 'active' : '';
        return `
          <button class="cat-item ${isActive}" data-category="${this.escapeHTML(c.name)}">
            <span class="nav-label-wrap">
              <span class="color-dot" style="background: ${c.color};"></span>
              <span>${this.escapeHTML(c.name)}</span>
            </span>
            <span class="nav-badge">${count}</span>
          </button>
        `;
      })
      .join('');

    this.sidebarCategoryList.innerHTML = allItem + catItems;

    this.sidebarCategoryList.querySelectorAll('.cat-item').forEach((item) => {
      item.addEventListener('click', () => {
        const catName = item.dataset.category;
        if (catName === 'all' || this.activeCategoryFilter.toLowerCase() === catName.toLowerCase()) {
          this.activeCategoryFilter = 'all';
        } else {
          this.activeCategoryFilter = catName;
        }
        this.renderSidebarCategories();
        this.render();
        if (window.innerWidth <= 850) this.toggleSidebar(false);
      });
    });
  }

  renderCategoryList() {
    if (!this.categoryListContainer) return;

    if (!this.categories || this.categories.length === 0) {
      this.categoryListContainer.innerHTML = `
        <div style="text-align: center; padding: 1rem; color: var(--text-muted); font-size: 0.88rem;">
          No hay categorías definidas.
        </div>
      `;
      return;
    }

    const canDelete = this.categories.length > 1;

    this.categoryListContainer.innerHTML = this.categories
      .map((c) => {
        const notesCount = this.notes.filter(
          (n) => n.category && n.category.toLowerCase() === c.name.toLowerCase()
        ).length;
        const countLabel = `(${notesCount} ${notesCount === 1 ? 'nota' : 'notas'})`;

        if (this.editingCategoryId === c.id) {
          return `
            <div class="category-item-row editing" id="cat-row-${c.id}">
              <div class="category-edit-form">
                <input type="color" class="cat-edit-color" id="editCatColor_${c.id}" value="${c.color || '#10b981'}" title="Color de la categoría">
                <input type="text" class="cat-edit-name" id="editCatName_${c.id}" value="${this.escapeHTML(c.name)}" placeholder="Nombre de categoría" required autocomplete="off">
                <div class="category-edit-actions">
                  <button type="button" class="btn btn-sm btn-save-cat" data-id="${c.id}" title="Guardar cambios">
                    <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                      <polyline points="20 6 9 17 4 12"></polyline>
                    </svg>
                  </button>
                  <button type="button" class="btn-secondary btn-sm btn-cancel-edit-cat" data-id="${c.id}" title="Cancelar">
                    ✕
                  </button>
                </div>
              </div>
            </div>
          `;
        }

        return `
          <div class="category-item-row" id="cat-row-${c.id}">
            <div class="category-info">
              <span class="color-dot" style="background: ${c.color || 'var(--accent)'};"></span>
              <strong class="category-name-text" title="${this.escapeHTML(c.name)}">${this.escapeHTML(c.name)}</strong>
              <span class="category-count-badge">${countLabel}</span>
            </div>
            <div class="category-row-actions">
              <button type="button" class="btn-action btn-edit-cat" data-id="${c.id}" title="Editar categoría">✏️</button>
              ${
                canDelete
                  ? `<button type="button" class="btn-action btn-delete-cat" data-id="${c.id}" title="Eliminar categoría">🗑️</button>`
                  : '<span class="cat-protected-badge" title="Categoría protegida (debe existir al menos una)">🔒</span>'
              }
            </div>
          </div>
        `;
      })
      .join('');

    // Listeners para iniciar edición
    this.categoryListContainer.querySelectorAll('.btn-edit-cat').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.startEditCategory(btn.dataset.id);
      });
    });

    // Listeners para guardar edición
    this.categoryListContainer.querySelectorAll('.btn-save-cat').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.saveEditCategory(btn.dataset.id);
      });
    });

    // Listeners para cancelar edición
    this.categoryListContainer.querySelectorAll('.btn-cancel-edit-cat').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.editingCategoryId = null;
        this.renderCategoryList();
      });
    });

    // Atajos de teclado en input de edición
    this.categoryListContainer.querySelectorAll('.cat-edit-name').forEach((input) => {
      input.addEventListener('keydown', (e) => {
        const catId = input.id.replace('editCatName_', '');
        if (e.key === 'Enter') {
          e.preventDefault();
          this.saveEditCategory(catId);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          this.editingCategoryId = null;
          this.renderCategoryList();
        }
      });
    });

    // Listeners para eliminar categoría
    this.categoryListContainer.querySelectorAll('.btn-delete-cat').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.deleteCategory(btn.dataset.id);
      });
    });
  }

  startEditCategory(catId) {
    this.editingCategoryId = catId;
    this.renderCategoryList();
    const input = document.getElementById(`editCatName_${catId}`);
    if (input) {
      input.focus();
      input.select();
    }
  }

  async saveEditCategory(catId) {
    const cat = this.categories.find((c) => c.id === catId);
    if (!cat) return;

    const nameInput = document.getElementById(`editCatName_${catId}`);
    const colorInput = document.getElementById(`editCatColor_${catId}`);
    if (!nameInput) return;

    const newName = nameInput.value.trim();
    const newColor = colorInput ? colorInput.value : (cat.color || '#10b981');

    if (!newName) {
      await this.showAlert({
        title: 'Nombre Requerido',
        message: 'El nombre de la categoría no puede estar vacío.',
        icon: '⚠️'
      });
      nameInput.focus();
      return;
    }

    // Comprobar si existe otra categoría con el mismo nombre
    const duplicate = this.categories.some(
      (c) => c.id !== catId && c.name.toLowerCase() === newName.toLowerCase()
    );
    if (duplicate) {
      await this.showAlert({
        title: 'Categoría Duplicada',
        message: `Ya existe otra categoría llamada "${newName}". Elige un nombre diferente.`,
        icon: '⚠️'
      });
      nameInput.focus();
      return;
    }

    const oldName = cat.name;
    cat.name = newName;
    cat.color = newColor;

    // Si cambió el nombre, actualizar todas las notas asociadas
    if (oldName.toLowerCase() !== newName.toLowerCase()) {
      this.notes.forEach((n) => {
        if (n.category && n.category.toLowerCase() === oldName.toLowerCase()) {
          n.category = newName;
        }
      });

      if (this.activeCategoryFilter && this.activeCategoryFilter.toLowerCase() === oldName.toLowerCase()) {
        this.activeCategoryFilter = newName;
      }
    }

    this.editingCategoryId = null;
    await this.saveData({ immediate: true });

    this.populateCategoryOptions();
    this.renderSidebarCategories();
    this.renderCategoryList();
    this.render();
  }

  async deleteCategory(catId) {
    const cat = this.categories.find((c) => c.id === catId);
    if (!cat) return;

    if (this.categories.length <= 1) {
      await this.showAlert({
        title: 'Categoría Protegida',
        message: 'Debe existir al menos una categoría en el sistema.',
        icon: '🔒'
      });
      return;
    }

    const countNotes = this.notes.filter(
      (n) => n.category && n.category.toLowerCase() === cat.name.toLowerCase()
    ).length;

    const fallbackCat =
      this.categories.find((c) => c.id !== catId && c.name.toLowerCase() === 'general') ||
      this.categories.find((c) => c.id !== catId) ||
      this.categories[0];

    const msg = countNotes > 0
      ? `¿Eliminar la categoría "${cat.name}"?\n\n${countNotes} nota(s) asociada(s) se reasignarán automáticamente a la categoría "${fallbackCat.name}".`
      : `¿Estás seguro de que deseas eliminar permanentemente la categoría "${cat.name}"?`;

    const confirmed = await this.showConfirm({
      title: 'Eliminar Categoría',
      message: msg,
      icon: '🗑️',
      confirmText: 'Eliminar Categoría',
      cancelText: 'Cancelar',
      isDanger: true
    });

    if (confirmed) {
      this.categories = this.categories.filter((c) => c.id !== catId);

      this.notes.forEach((n) => {
        if (n.category && n.category.toLowerCase() === cat.name.toLowerCase()) {
          n.category = fallbackCat.name;
        }
      });

      if (this.activeCategoryFilter && this.activeCategoryFilter.toLowerCase() === cat.name.toLowerCase()) {
        this.activeCategoryFilter = 'all';
      }

      await this.saveData({ immediate: true });

      this.populateCategoryOptions();
      this.renderSidebarCategories();
      this.renderCategoryList();
      this.render();
    }
  }

  bindEvents() {
    // Menú móvil / Backdrop
    this.mobileMenuBtn.addEventListener('click', () => this.toggleSidebar(true));
    this.mobileCloseSidebarBtn.addEventListener('click', () => this.toggleSidebar(false));
    this.sidebarBackdrop.addEventListener('click', () => this.toggleSidebar(false));

    // Formulario Toggle (Sidebar, Botón Superior y FAB Flotante)
    if (this.toggleFormBtn) this.toggleFormBtn.addEventListener('click', () => this.toggleForm());
    if (this.topbarNewNoteBtn) this.topbarNewNoteBtn.addEventListener('click', () => this.toggleForm());
    if (this.fabNewNoteBtn) this.fabNewNoteBtn.addEventListener('click', () => this.toggleForm());
    if (this.closeFormBtn) this.closeFormBtn.addEventListener('click', () => this.toggleForm(false));

    // Navegación por Estado en Sidebar
    this.navItems.forEach((item) => {
      item.addEventListener('click', () => {
        this.navItems.forEach((n) => n.classList.remove('active'));
        item.classList.add('active');
        this.statusFilter = item.dataset.statusFilter;
        this.render();
        if (window.innerWidth <= 850) this.toggleSidebar(false);
      });
    });

    // Tema
    this.themeToggleBtn.addEventListener('click', () => this.toggleTheme());

    // Nueva Nota
    this.newNoteForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.handleAddNote();
    });

    // Búsqueda
    this.searchInput.addEventListener('input', (e) => {
      this.searchQuery = e.target.value.toLowerCase().trim();
      this.render();
    });

    // Ordenación
    this.sortSelect.addEventListener('change', (e) => {
      this.currentSort = e.target.value;
      this.render();
    });

    // Modal Detalle
    this.closeDetailModalBtn.addEventListener('click', () => this.closeDetailModal());
    this.closeDetailBtn.addEventListener('click', () => this.closeDetailModal());
    this.editFromDetailBtn.addEventListener('click', () => {
      const id = this.currentDetailNoteId;
      this.closeDetailModal();
      this.openEditModal(id);
    });

    // Modal Editar
    this.closeEditModalBtn.addEventListener('click', () => this.closeEditModal());
    this.cancelEditBtn.addEventListener('click', () => this.closeEditModal());
    this.editNoteForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.handleSaveEdit();
    });

    // Modal Categoría
    this.openCategoryModalBtn.addEventListener('click', () => this.openCategoryModal());
    this.closeCategoryModalBtn.addEventListener('click', () => this.closeCategoryModal());
    this.cancelCategoryBtn.addEventListener('click', () => this.closeCategoryModal());
    this.newCategoryForm.addEventListener('submit', (e) => {
      e.preventDefault();
      this.handleAddCategory();
    });

    // Sincronización Google Drive y Recuperación de Versiones
    if (this.connectDriveBtn) {
      this.connectDriveBtn.addEventListener('click', () => this.handleConnectGoogleDrive());
    }
    if (this.topbarSyncBtn) {
      this.topbarSyncBtn.addEventListener('click', async () => {
        if (!this.driveAccessToken) {
          this.handleConnectGoogleDrive();
        } else {
          this.showSyncToast('Sincronizando con Google Drive...');
          await this.syncWithGoogleDrive();
        }
      });
    }
    if (this.manualSyncBtn) {
      this.manualSyncBtn.addEventListener('click', async () => {
        this.showSyncToast('Sincronizando notas...');
        await this.syncWithGoogleDrive();
      });
    }
    if (this.openRecoveryBtn) {
      this.openRecoveryBtn.addEventListener('click', () => {
        this.openRecoveryModal();
        if (window.innerWidth <= 850) this.toggleSidebar(false);
      });
    }
    if (this.closeRecoveryModalBtn) {
      this.closeRecoveryModalBtn.addEventListener('click', () => this.closeRecoveryModal());
    }
    if (this.cancelRecoveryBtn) {
      this.cancelRecoveryBtn.addEventListener('click', () => this.closeRecoveryModal());
    }
    if (this.recoveryModal) {
      this.recoveryModal.addEventListener('click', (e) => {
        if (e.target === this.recoveryModal) this.closeRecoveryModal();
      });
    }
    if (this.disconnectDriveBtn) {
      this.disconnectDriveBtn.addEventListener('click', async () => {
        const confirmed = await this.showConfirm({
          title: 'Cerrar Sesión de Google Drive',
          message: 'Tus notas están guardadas en tu Google Drive (carpeta <strong>SmartNotes/notas.json</strong>).<br><br>Al cerrar sesión en este dispositivo, las notas se ocultarán de la pantalla hasta que vuelvas a conectar tu cuenta de Google.<br><br>¿Deseas cerrar la sesión ahora?',
          icon: '☁️',
          confirmText: 'Cerrar Sesión',
          cancelText: 'Continuar Conectado'
        });
        if (confirmed) {
          this.disconnectGoogleDrive();
        }
      });
    }

    // Escala de texto
    if (this.textSizeSelect) {
      this.textSizeSelect.addEventListener('change', (e) => {
        const scale = e.target.value;
        this.applyTextScale(scale);
        StorageService.saveTextScale(scale);
      });
    }

    // Conmutador de Vista (Cuadrícula / Lista de una tarea por línea)
    if (this.viewToggleBtn) {
      this.viewToggleBtn.addEventListener('click', () => this.toggleViewMode());
    }

    // Restablecer tamaño de tarjetas
    if (this.resetCardSizeBtn) {
      this.resetCardSizeBtn.addEventListener('click', () => {
        this.applyCardSize(DEFAULT_CARD_SIZE.width, DEFAULT_CARD_SIZE.height);
        StorageService.resetCardSize();
      });
    }

    // Adaptar modo al redimensionar ventana
    window.addEventListener('resize', () => {
      this.checkSingleRowLayout();
      this.applyViewMode();
    });

    // Navegación con Tabulador secuencial (Título -> Descripción -> Categoría -> Fecha)
    this.setupFormTabNavigation();
  }

  setupFormTabNavigation() {
    // 1. Formulario de Nueva Nota: Título -> Descripción -> Categoría -> Fecha
    const newNoteFields = [
      this.noteTitleInput,
      this.noteContentInput,
      this.noteCategorySelect,
      this.noteDueDateInput
    ];

    newNoteFields.forEach((field, index) => {
      if (!field) return;
      field.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') {
          if (!e.shiftKey) {
            // Tab hacia adelante
            if (index < newNoteFields.length - 1) {
              e.preventDefault();
              newNoteFields[index + 1].focus();
            }
          } else {
            // Shift + Tab hacia atrás
            if (index > 0) {
              e.preventDefault();
              newNoteFields[index - 1].focus();
            }
          }
        }
      });
    });

    const newNoteSubmitBtn = this.newNoteForm.querySelector('button[type="submit"]');
    if (newNoteSubmitBtn) {
      newNoteSubmitBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Tab' && e.shiftKey) {
          e.preventDefault();
          this.noteDueDateInput.focus();
        }
      });
    }

    // 2. Formulario de Edición de Nota: Título -> Descripción -> Categoría -> Fecha
    const editFields = [
      this.editNoteTitle,
      this.editNoteContent,
      this.editNoteCategory,
      this.editNoteDueDate
    ];

    editFields.forEach((field, index) => {
      if (!field) return;
      field.addEventListener('keydown', (e) => {
        if (e.key === 'Tab') {
          if (!e.shiftKey) {
            if (index < editFields.length - 1) {
              e.preventDefault();
              editFields[index + 1].focus();
            }
          } else {
            if (index > 0) {
              e.preventDefault();
              editFields[index - 1].focus();
            }
          }
        }
      });
    });

    const editSubmitBtn = this.editNoteForm ? this.editNoteForm.querySelector('button[type="submit"]') : null;
    if (editSubmitBtn) {
      editSubmitBtn.addEventListener('keydown', (e) => {
        if (e.key === 'Tab' && e.shiftKey) {
          e.preventDefault();
          this.editNoteDueDate.focus();
        }
      });
    }
  }

  async handleAddNote() {
    if (!this.driveAccessToken) {
      this.showAlert({
        title: 'Conexión Requerida',
        message: 'Por favor inicia sesión con tu cuenta de Google Drive para guardar y sincronizar tus notas en la nube.',
        icon: '☁️',
        confirmText: 'Conectar con Google',
        onConfirmAction: () => {
          this.handleConnectGoogleDrive();
        }
      });
      return;
    }

    const title = this.noteTitleInput.value.trim();
    const content = this.noteContentInput.value.trim();
    const category = this.noteCategorySelect.value;
    const due_date = this.noteDueDateInput.value;

    if (!title) return;

    const nowIso = new Date().toISOString();
    const newNote = {
      id: 'note-' + Date.now(),
      title,
      content,
      category,
      due_date: due_date || '',
      is_completed: false,
      created_at: nowIso,
      updated_at: nowIso,
      sync_status: this.driveAccessToken ? 'pending' : 'local'
    };

    this.notes.unshift(newNote);
    this.newNoteForm.reset();
    this.toggleForm(false);
    this.renderSidebarCategories();
    this.render();
    await this.saveData({ immediate: true });
  }

  openDetailModal(noteId) {
    const note = this.notes.find((n) => n.id === noteId);
    if (!note) return;

    this.currentDetailNoteId = note.id;
    this.detailTitle.textContent = note.title;
    this.detailContent.textContent = note.content || 'Esta nota no tiene descripción detallada.';
    this.detailCreatedAt.textContent = `Registrada el ${this.formatDate(note.created_at)}`;

    const catColor = this.getCategoryColor(note.category);
    const todayStr = new Date().toISOString().split('T')[0];

    let dueHtml = '';
    if (note.due_date) {
      let badgeClass = 'due-future';
      let label = `📅 Fecha Límite: ${note.due_date}`;
      if (!note.is_completed) {
        if (note.due_date < todayStr) {
          badgeClass = 'due-overdue';
          label = `⚠️ Vencida (${note.due_date})`;
        } else if (note.due_date === todayStr) {
          badgeClass = 'due-today';
          label = `⏰ Vence hoy`;
        }
      }
      dueHtml = `<span class="due-badge ${badgeClass}">${label}</span>`;
    }

    const statusBadge = note.is_completed
      ? '<span class="badge" style="background: rgba(16, 185, 129, 0.15); color: #10b981;">✅ Completada</span>'
      : '<span class="badge" style="background: rgba(56, 189, 248, 0.15); color: #38bdf8;">⏳ Pendiente</span>';

    this.detailMetaRow.innerHTML = `
      <span class="badge" style="background: ${catColor}22; color: ${catColor}; border: 1px solid ${catColor}44;">
        🏷️ ${this.escapeHTML(note.category)}
      </span>
      ${statusBadge}
      ${dueHtml}
    `;

    this.detailModal.classList.add('active');
  }

  closeDetailModal() {
    this.detailModal.classList.remove('active');
    this.currentDetailNoteId = null;
  }

  openEditModal(noteId) {
    const note = this.notes.find((n) => n.id === noteId);
    if (!note) return;

    this.editNoteId.value = note.id;
    this.editNoteTitle.value = note.title;
    this.editNoteContent.value = note.content || '';
    this.editNoteCategory.value = note.category;
    this.editNoteDueDate.value = note.due_date || '';

    this.editModal.classList.add('active');
  }

  closeEditModal() {
    this.editModal.classList.remove('active');
  }

  async handleSaveEdit() {
    const noteId = this.editNoteId.value;
    const note = this.notes.find((n) => n.id === noteId);
    if (!note) return;

    note.title = this.editNoteTitle.value.trim();
    note.content = this.editNoteContent.value.trim();
    note.category = this.editNoteCategory.value;
    note.due_date = this.editNoteDueDate.value || '';
    note.updated_at = new Date().toISOString();
    note.sync_status = this.driveAccessToken ? 'pending' : 'local';

    this.closeEditModal();
    this.renderSidebarCategories();
    this.render();
    await this.saveData({ immediate: true });
  }

  openCategoryModal() {
    this.editingCategoryId = null;
    this.renderCategoryList();
    this.categoryModal.classList.add('active');
    setTimeout(() => {
      if (this.newCategoryName) this.newCategoryName.focus();
    }, 100);
  }

  closeCategoryModal() {
    this.editingCategoryId = null;
    this.categoryModal.classList.remove('active');
    this.newCategoryForm.reset();
  }

  async handleAddCategory() {
    const name = this.newCategoryName.value.trim();
    const color = this.newCategoryColor.value || '#10b981';

    if (!name) return;

    const exists = this.categories.some((c) => c.name.toLowerCase() === name.toLowerCase());
    if (exists) {
      await this.showAlert({
        title: 'Categoría Duplicada',
        message: `Ya existe una categoría con el nombre "${name}". Elige otro nombre.`,
        icon: '⚠️'
      });
      this.newCategoryName.focus();
      return;
    }

    const newCat = {
      id: 'cat-' + Date.now(),
      name,
      color
    };

    this.categories.push(newCat);
    await this.saveData({ immediate: true });

    this.populateCategoryOptions();
    this.renderSidebarCategories();
    this.renderCategoryList();
    this.newCategoryForm.reset();
    if (this.newCategoryColor) this.newCategoryColor.value = '#10b981';
    this.render();
  }

  async toggleNoteStatus(noteId) {
    const note = this.notes.find((n) => n.id === noteId);
    if (note) {
      note.is_completed = !note.is_completed;
      note.updated_at = new Date().toISOString();
      note.sync_status = this.driveAccessToken ? 'pending' : 'local';
      this.render();
      await this.saveData({ immediate: true });
    }
  }

  async deleteNote(noteId) {
    const note = this.notes.find((n) => n.id === noteId);
    const title = note ? `"${note.title}"` : 'esta nota';

    const confirmed = await this.showConfirm({
      title: 'Eliminar Nota',
      message: `¿Estás seguro de que deseas eliminar permanentemente ${title}?`,
      icon: '🗑️',
      confirmText: 'Eliminar',
      cancelText: 'Cancelar',
      isDanger: true
    });

    if (confirmed) {
      this.notes = this.notes.filter((n) => n.id !== noteId);
      this.renderSidebarCategories();
      this.render();
      await this.saveData({ immediate: true });
    }
  }

  // --- Sincronización en la Nube con Google Drive (OAuth 2.0 / GIS + Tauri Desktop) ---
  isTauriDesktop() {
    return Boolean(window.__TAURI__ && window.__TAURI__.core && typeof window.__TAURI__.core.invoke === 'function');
  }

  tauriInvoke(cmd, args = {}) {
    return window.__TAURI__.core.invoke(cmd, args);
  }

  scheduleTauriTokenRefresh(expiresIn = 3600) {
    if (this.tauriRefreshTimer) {
      clearTimeout(this.tauriRefreshTimer);
      this.tauriRefreshTimer = null;
    }
    const delaySecs = Math.max((Number(expiresIn) || 3600) - 300, 60);
    this.tauriRefreshTimer = setTimeout(() => {
      this.refreshTauriDesktopToken({ silent: true });
    }, delaySecs * 1000);
  }

  async refreshTauriDesktopToken({ silent = true } = {}) {
    if (!this.isTauriDesktop()) return false;
    try {
      const session = await this.tauriInvoke('google_desktop_get_session', { forceRefresh: true });
      if (session && session.access_token) {
        this.driveAccessToken = session.access_token;
        this.isDesktopOfflineCache = false;
        try {
          localStorage.setItem('smartnotes_gdrive_connected', 'true');
          localStorage.setItem('smartnotes_gdrive_token', session.access_token);
          const exp = Date.now() + (Number(session.expires_in) || 3600) * 1000;
          localStorage.setItem('smartnotes_gdrive_expires_at', String(exp));
          if (session.user) {
            this.driveUser = session.user;
            localStorage.setItem('smartnotes_gdrive_user', JSON.stringify(session.user));
          }
        } catch {}
        this.scheduleTauriTokenRefresh(session.expires_in);
        this.updateGoogleSyncUI('connected');
        return true;
      }
    } catch (err) {
      const msg = String(err || '');
      if (msg.includes('SESSION_REVOKED')) {
        this.driveAccessToken = null;
        this.isDesktopOfflineCache = false;
        this.updateGoogleSyncUI('reconnect', 'Sesión revocada — reconecta con Google');
        if (!silent) {
          this.showSyncToast('Tu sesión de Google expiró o fue revocada. Pulsa Reconectar.', true);
        }
        this.render();
      } else {
        console.warn('Error renovando sesión de escritorio:', msg);
      }
    }
    return false;
  }

  async restoreTauriDesktopSession() {
    this.isRestoringDesktopSession = true;
    if (localStorage.getItem('smartnotes_gdrive_connected') === 'true') {
      this.updateGoogleSyncUI('syncing', 'Restaurando sesión de Google...');
    }

    try {
      const session = await this.tauriInvoke('google_desktop_get_session', { forceRefresh: false });
      if (session && session.access_token) {
        this.driveAccessToken = session.access_token;
        this.isDesktopOfflineCache = false;
        try {
          localStorage.setItem('smartnotes_gdrive_connected', 'true');
          localStorage.setItem('smartnotes_gdrive_token', session.access_token);
          const exp = Date.now() + (Number(session.expires_in) || 3600) * 1000;
          localStorage.setItem('smartnotes_gdrive_expires_at', String(exp));
          if (session.user) {
            this.driveUser = session.user;
            localStorage.setItem('smartnotes_gdrive_user', JSON.stringify(session.user));
          }
        } catch {}

        this.scheduleTauriTokenRefresh(session.expires_in);
        this.isRestoringDesktopSession = false;
        await this.syncWithGoogleDrive();
      } else {
        this.isRestoringDesktopSession = false;
        this.isDesktopOfflineCache = false;
        this.updateGoogleSyncUI('disconnected');
        this.render();
      }
    } catch (err) {
      this.isRestoringDesktopSession = false;
      const msg = String(err || '');
      if (msg.includes('SESSION_REVOKED')) {
        this.driveAccessToken = null;
        this.isDesktopOfflineCache = false;
        this.updateGoogleSyncUI('reconnect', 'Vuelve a iniciar sesión');
      } else {
        // Error de red al iniciar: conservar caché local visible y avisar
        this.isDesktopOfflineCache = this.notes.length > 0;
        this.updateGoogleSyncUI('reconnect', 'Sin conexión (modo local)');
        if (this.notes.length > 0) {
          this.showSyncToast('Sin conexión. Mostrando tus notas guardadas en caché.', true);
        }
      }
      this.render();
    }
  }

  initGoogleDrive() {
    if (this.isTauriDesktop()) {
      this.restoreTauriDesktopSession();
      return;
    }

    this.googleClientId = GOOGLE_CLIENT_ID;
    const isDriveConnected = localStorage.getItem('smartnotes_gdrive_connected') === 'true';

    if (isDriveConnected) {
      const token = localStorage.getItem('smartnotes_gdrive_token');
      const expiresAt = parseInt(localStorage.getItem('smartnotes_gdrive_expires_at') || '0', 10);
      const isTokenValid = token && Date.now() < (expiresAt - 60000); // 1 minuto de margen de seguridad

      if (isTokenValid) {
        this.driveAccessToken = token;
        this.updateGoogleSyncUI('connected');
        setTimeout(() => this.syncWithGoogleDrive(), 300);
      } else {
        // Token expirado: sesión pausada manteniendo notas visibles de caché
        this.updateGoogleSyncUI('reconnect', 'Sesión pausada');
      }
    } else {
      this.updateGoogleSyncUI('disconnected');
    }

    this.setupGisClient();
  }

  setupGisClient() {
    if (this.isTauriDesktop() || !this.googleClientId) return;
    if (window.google && window.google.accounts && window.google.accounts.oauth2) {
      try {
        this.driveTokenClient = window.google.accounts.oauth2.initTokenClient({
          client_id: this.googleClientId,
          scope: 'https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/userinfo.email',
          callback: (tokenResponse) => {
            if (tokenResponse && tokenResponse.access_token) {
              this.handleDriveTokenReceived(tokenResponse.access_token, tokenResponse.expires_in);
            } else if (tokenResponse && tokenResponse.error) {
              console.log('[Google OAuth status]:', tokenResponse.error);
              if (localStorage.getItem('smartnotes_gdrive_connected') === 'true') {
                this.updateGoogleSyncUI('reconnect', 'Sesión expirada');
              } else {
                this.updateGoogleSyncUI('disconnected');
                this.showAlert({
                  title: 'Error de Autenticación',
                  message: 'No se pudo iniciar sesión con Google: ' + tokenResponse.error,
                  icon: '⚠️'
                });
              }
            }
          }
        });

        // Si el usuario ya estaba conectado y el token expiró, intentar renovación silenciosa en segundo plano
        const isDriveConnected = localStorage.getItem('smartnotes_gdrive_connected') === 'true';
        if (isDriveConnected && !this.driveAccessToken) {
          try {
            const reqOpts = { prompt: '' };
            if (this.driveUser && this.driveUser.email) {
              reqOpts.hint = this.driveUser.email;
            }
            this.driveTokenClient.requestAccessToken(reqOpts);
          } catch (e) {
            console.log('Renovación automática silenciosa requiere interacción del usuario');
          }
        }
      } catch (err) {
        console.warn('Fallo al inicializar Google Identity Client:', err);
      }
    } else {
      setTimeout(() => this.setupGisClient(), 500);
    }
  }

  async handleConnectGoogleDrive() {
    if (this.isTauriDesktop()) {
      this.updateGoogleSyncUI('syncing', 'Completa el inicio de sesión en tu navegador...');
      try {
        const loginHint = this.driveUser && this.driveUser.email ? this.driveUser.email : null;
        const res = await this.tauriInvoke('google_desktop_login', { loginHint });
        if (res && res.access_token) {
          this.scheduleTauriTokenRefresh(res.expires_in);
          await this.handleDriveTokenReceived(res.access_token, res.expires_in, res.user || null);
        }
      } catch (err) {
        console.error('Error en OAuth de escritorio:', err);
        if (localStorage.getItem('smartnotes_gdrive_connected') === 'true') {
          this.updateGoogleSyncUI('reconnect', 'Inicio de sesión incompleto');
        } else {
          this.updateGoogleSyncUI('disconnected');
        }
        await this.showAlert({
          title: 'Inicio de Sesión con Google',
          message: String(err || 'No se pudo completar el inicio de sesión con Google.'),
          icon: '⚠️'
        });
      }
      return;
    }

    if (!window.google || !window.google.accounts || !window.google.accounts.oauth2) {
      this.showAlert({
        title: 'Cargando Servicios de Google',
        message: 'Los servicios de Google aún se están cargando en tu navegador. Comprueba tu conexión a Internet e inténtalo en unos segundos.',
        icon: '⏳'
      });
      return;
    }

    if (!this.driveTokenClient) {
      this.setupGisClient();
    }

    if (this.driveTokenClient) {
      this.updateGoogleSyncUI('syncing', 'Iniciando sesión...');
      const reqOpts = { prompt: '' };
      if (this.driveUser && this.driveUser.email) {
        reqOpts.hint = this.driveUser.email;
      }
      this.driveTokenClient.requestAccessToken(reqOpts);
    }
  }

  async handleDriveTokenReceived(accessToken, expiresIn = 3600, userProfile = null) {
    this.driveAccessToken = accessToken;
    this.isDesktopOfflineCache = false;
    try {
      localStorage.setItem('smartnotes_gdrive_connected', 'true');
      localStorage.setItem('smartnotes_gdrive_token', accessToken);
      const exp = Date.now() + (Number(expiresIn) || 3600) * 1000;
      localStorage.setItem('smartnotes_gdrive_expires_at', String(exp));
    } catch (e) {
      console.warn('Error guardando token de sesión:', e);
    }

    if (userProfile) {
      this.driveUser = userProfile;
      try {
        localStorage.setItem('smartnotes_gdrive_user', JSON.stringify(userProfile));
      } catch {}
    } else {
      this.updateGoogleSyncUI('syncing', 'Obteniendo perfil...');
      try {
        const userRes = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` }
        });
        if (userRes.ok) {
          this.driveUser = await userRes.json();
          try {
            localStorage.setItem('smartnotes_gdrive_user', JSON.stringify(this.driveUser));
          } catch {}
        }
      } catch (e) {
        console.warn('No se pudo obtener información del perfil:', e);
      }
    }

    await this.syncWithGoogleDrive();
  }

  async getOrCreateDriveFolder() {
    try {
      const q = encodeURIComponent(`name = '${DRIVE_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
      const searchRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)`, {
        headers: { Authorization: `Bearer ${this.driveAccessToken}` }
      });
      if (searchRes.ok) {
        const data = await searchRes.json();
        if (data.files && data.files.length > 0) {
          return data.files[0].id;
        }
      }

      // No existe la carpeta SmartNotes: crearla
      const createRes = await fetch('https://www.googleapis.com/drive/v3/files', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.driveAccessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          name: DRIVE_FOLDER_NAME,
          mimeType: 'application/vnd.google-apps.folder'
        })
      });
      if (createRes.ok) {
        const folder = await createRes.json();
        return folder.id;
      }
    } catch (e) {
      console.warn('Error gestionando carpeta SmartNotes en Drive:', e);
    }
    return null;
  }

  async syncWithGoogleDrive(isRetry = false) {
    if (!this.driveAccessToken) return;
    this.updateGoogleSyncUI('syncing', 'Buscando carpeta SmartNotes...');

    try {
      const folderId = await this.getOrCreateDriveFolder();
      this.driveFolderId = folderId;

      this.updateGoogleSyncUI('syncing', 'Buscando notas.json...');

      let q = "name = 'notas.json' and trashed = false";
      if (folderId) {
        q = `name = 'notas.json' and '${folderId}' in parents and trashed = false`;
      }

      const searchRes = await fetch(`https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,modifiedTime)`, {
        headers: { Authorization: `Bearer ${this.driveAccessToken}` }
      });

      if (!searchRes.ok) {
        if (searchRes.status === 401 && this.isTauriDesktop() && !isRetry) {
          const refreshed = await this.refreshTauriDesktopToken({ silent: true });
          if (refreshed) {
            return await this.syncWithGoogleDrive(true);
          }
        }
        throw new Error('Error al conectar con Google Drive: ' + searchRes.statusText);
      }

      const searchData = await searchRes.json();

      if (searchData.files && searchData.files.length > 0) {
        this.driveFileId = searchData.files[0].id;
        localStorage.setItem('smartnotes_gdrive_file_id', this.driveFileId);

        this.updateGoogleSyncUI('syncing', 'Descargando notas...');
        const fileRes = await fetch(`https://www.googleapis.com/drive/v3/files/${this.driveFileId}?alt=media`, {
          headers: { Authorization: `Bearer ${this.driveAccessToken}` }
        });

        if (fileRes.ok) {
          const content = await fileRes.text();
          if (content.trim()) {
            try {
              const parsed = JSON.parse(content);
              let driveNotes = [];
              let driveCategories = [];
              if (Array.isArray(parsed)) {
                driveNotes = parsed;
              } else if (parsed && typeof parsed === 'object') {
                if (Array.isArray(parsed.notes)) driveNotes = parsed.notes;
                if (Array.isArray(parsed.categories)) driveCategories = parsed.categories;
              }

              // SMART MERGE BIDIRECCIONAL: Jamás sobreescribir notas locales a ciegas
              this.notes = this.mergeNotes(this.notes, driveNotes);
              if (driveCategories.length) {
                this.categories = this.mergeCategories(this.categories, driveCategories);
              }
            } catch (pe) {
              console.warn('Formato inválido en Drive notas.json:', pe);
            }
          }
        }
      } else {
        // Crear notas.json dentro de la carpeta SmartNotes
        this.updateGoogleSyncUI('syncing', 'Creando notas.json en SmartNotes...');
        const metadata = {
          name: 'notas.json',
          mimeType: 'application/json'
        };
        if (folderId) {
          metadata.parents = [folderId];
        }

        const payload = {
          version: 1,
          created_at: new Date().toISOString(),
          notes: this.notes.length ? this.notes : [...INITIAL_SEED_NOTES],
          categories: this.categories
        };

        const form = new FormData();
        form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }));
        form.append('file', new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }));

        const createRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.driveAccessToken}` },
          body: form
        });

        if (createRes.ok) {
          const createdData = await createRes.json();
          this.driveFileId = createdData.id;
          localStorage.setItem('smartnotes_gdrive_file_id', this.driveFileId);
        }
      }

      this.populateCategoryOptions();
      this.renderSidebarCategories();
      this.cacheLocalData();
      this.updateGoogleSyncUI('connected');
      this.updateSyncIndicators();
      this.render();

      // Si tras el merge hay notas pendientes de subir a Drive, guardarlas de inmediato
      const hasPending = this.notes.some((n) => n.sync_status === 'pending');
      if (hasPending) {
        await this.saveToGoogleDriveImmediate({ silentToast: true });
      }
    } catch (err) {
      console.error('Error sincronizando con Google Drive:', err);
      if (localStorage.getItem('smartnotes_gdrive_connected') === 'true') {
        this.updateGoogleSyncUI('reconnect', 'Error de conexión');
      } else {
        this.updateGoogleSyncUI('disconnected');
      }
      await this.showAlert({
        title: 'Error de Google Drive',
        message: 'Ocurrió un problema al sincronizar con tu Google Drive:\n' + err.message,
        icon: '⚠️'
      });
    }
  }

  /**
   * Fusión inteligente bidireccional de notas.
   * Garantiza que ninguna nota local se pierda si la copia en la nube es anterior o incompleta.
   */
  mergeNotes(localNotes, driveNotes) {
    if (!Array.isArray(localNotes) || localNotes.length === 0) {
      return (driveNotes || []).map((n) => ({ ...n, sync_status: 'synced' }));
    }
    if (!Array.isArray(driveNotes) || driveNotes.length === 0) {
      return localNotes.map((n) => ({ ...n, sync_status: 'pending' }));
    }

    const driveMap = new Map();
    driveNotes.forEach((n) => {
      if (n && n.id) driveMap.set(n.id, n);
    });

    const localMap = new Map();
    localNotes.forEach((n) => {
      if (n && n.id) localMap.set(n.id, n);
    });

    const merged = [];

    // Recorrer notas locales: si no están en Drive o son más recientes, preservarlas
    localNotes.forEach((localNote) => {
      const driveNote = driveMap.get(localNote.id);
      if (!driveNote) {
        // Creada localmente, pendiente de subir a Drive
        merged.push({
          ...localNote,
          sync_status: 'pending'
        });
      } else {
        const localTime = new Date(localNote.updated_at || localNote.created_at || 0).getTime();
        const driveTime = new Date(driveNote.updated_at || driveNote.created_at || 0).getTime();

        if (localTime > driveTime) {
          merged.push({
            ...localNote,
            sync_status: 'pending'
          });
        } else {
          merged.push({
            ...driveNote,
            sync_status: 'synced'
          });
        }
      }
    });

    // Agregar notas que están en Drive pero no estaban en local
    driveNotes.forEach((driveNote) => {
      if (!localMap.has(driveNote.id)) {
        merged.push({
          ...driveNote,
          sync_status: 'synced'
        });
      }
    });

    return merged;
  }

  mergeCategories(localCats, driveCats) {
    const list = Array.isArray(localCats) ? [...localCats] : [...DEFAULT_CATEGORIES];
    if (Array.isArray(driveCats)) {
      driveCats.forEach((dc) => {
        if (!list.some((lc) => lc.name.toLowerCase() === dc.name.toLowerCase())) {
          list.push(dc);
        }
      });
    }
    return list;
  }

  cacheLocalData() {
    try {
      if (localStorage.getItem('smartnotes_gdrive_connected') === 'true') {
        const prev = localStorage.getItem('smartnotes_cached_notes');
        if (prev) {
          localStorage.setItem('smartnotes_backup_prev', prev);
        }
        localStorage.setItem('smartnotes_cached_notes', JSON.stringify(this.notes));
        localStorage.setItem('smartnotes_cached_categories', JSON.stringify(this.categories));
        localStorage.setItem('smartnotes_backup_latest', JSON.stringify({
          timestamp: new Date().toISOString(),
          notes: this.notes,
          categories: this.categories
        }));
      }
    } catch (e) {
      console.warn('Error guardando copia local en caché:', e);
    }
  }

  scheduleDriveSave() {
    if (this.driveSaveTimeout) clearTimeout(this.driveSaveTimeout);
    this.updateGoogleSyncUI('saving');
    this.driveSaveTimeout = setTimeout(() => {
      this.saveToGoogleDriveImmediate({ silentToast: false });
    }, 600);
  }

  async saveToGoogleDrive() {
    return await this.saveToGoogleDriveImmediate({ silentToast: false });
  }

  async saveToGoogleDriveImmediate(options = { silentToast: false }) {
    if (!this.driveAccessToken || !this.driveFileId) return false;

    this.updateGoogleSyncUI('saving');
    if (this.topbarSyncIcon) this.topbarSyncIcon.textContent = '☁️⏳';

    try {
      const payload = {
        version: 1,
        last_synced: new Date().toISOString(),
        notes: this.notes.map((n) => {
          const clean = { ...n };
          delete clean.sync_status;
          return clean;
        }),
        categories: this.categories
      };

      const res = await fetch(`https://www.googleapis.com/upload/drive/v3/files/${this.driveFileId}?uploadType=media`, {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${this.driveAccessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload, null, 2)
      });

      if (!res.ok) {
        if (res.status === 401) {
          if (this.isTauriDesktop() && !options._retried) {
            const refreshed = await this.refreshTauriDesktopToken({ silent: true });
            if (refreshed) {
              return await this.saveToGoogleDriveImmediate({ ...options, _retried: true });
            }
          }
          this.updateGoogleSyncUI('reconnect', 'Sesión expirada');
          this.showSyncToast('Sesión de Google expirada. Toca la nube para reconectar.', true);
          this.updateSyncIndicators();
          return false;
        }
        throw new Error('Error al guardar en Drive: ' + res.statusText);
      }

      // Éxito: marcar todas las notas locales como 'synced'
      this.notes.forEach((n) => {
        n.sync_status = 'synced';
      });
      this.cacheLocalData();
      this.updateGoogleSyncUI('connected');
      this.updateSyncIndicators();
      this.render();

      if (!options.silentToast) {
        this.showSyncToast('✓ Notas sincronizadas con Google Drive');
      }
      return true;
    } catch (err) {
      console.warn('Error guardando en Google Drive:', err);
      this.updateGoogleSyncUI('connected', 'Pendiente de sincronizar');
      this.showSyncToast('Guardado localmente. Pendiente de sincronizar con Drive.', true);
      this.updateSyncIndicators();
      return false;
    }
  }

  async saveData(options = {}) {
    this.cacheLocalData();
    this.updateSyncIndicators();
    if (this.driveAccessToken && this.driveFileId) {
      if (options.immediate) {
        return await this.saveToGoogleDriveImmediate(options);
      } else {
        this.scheduleDriveSave();
      }
    }
  }

  updateSyncIndicators() {
    const pendingCount = this.notes.filter((n) => n.sync_status === 'pending').length;

    if (this.topbarSyncBadge) {
      if (pendingCount > 0) {
        this.topbarSyncBadge.textContent = pendingCount;
        this.topbarSyncBadge.style.display = 'inline-block';
      } else {
        this.topbarSyncBadge.style.display = 'none';
      }
    }

    if (this.topbarSyncBtn) {
      this.topbarSyncBtn.classList.remove('synced', 'pending', 'error');
      if (!this.driveAccessToken) {
        this.topbarSyncBtn.title = 'Google Drive desconectado. Haz clic para conectar.';
        if (this.topbarSyncIcon) this.topbarSyncIcon.textContent = '☁️';
      } else if (pendingCount > 0) {
        this.topbarSyncBtn.classList.add('pending');
        this.topbarSyncBtn.title = `${pendingCount} ${pendingCount === 1 ? 'nota pendiente' : 'notas pendientes'} de sincronizar con Google Drive. Haz clic para sincronizar.`;
        if (this.topbarSyncIcon) this.topbarSyncIcon.textContent = '☁️⏳';
      } else {
        this.topbarSyncBtn.classList.add('synced');
        this.topbarSyncBtn.title = 'Todas las notas sincronizadas con Google Drive. Haz clic para refrescar.';
        if (this.topbarSyncIcon) this.topbarSyncIcon.textContent = '☁️✓';
      }
    }
  }

  showSyncToast(message, isWarning = false) {
    let toast = document.getElementById('syncToast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'syncToast';
      toast.className = 'sync-toast';
      document.body.appendChild(toast);
    }
    toast.className = `sync-toast ${isWarning ? 'warning' : ''}`;
    toast.innerHTML = isWarning ? `<span>⚠️</span> ${message}` : `<span>✓</span> ${message}`;
    void toast.offsetWidth;
    toast.classList.add('show');
    if (this._syncToastTimeout) clearTimeout(this._syncToastTimeout);
    this._syncToastTimeout = setTimeout(() => {
      toast.classList.remove('show');
    }, 3800);
  }

  disconnectGoogleDrive() {
    if (this.tauriRefreshTimer) {
      clearTimeout(this.tauriRefreshTimer);
      this.tauriRefreshTimer = null;
    }
    if (this.isTauriDesktop()) {
      this.tauriInvoke('google_desktop_logout').catch(() => {});
    }
    this.driveAccessToken = null;
    this.isDesktopOfflineCache = false;
    this.driveUser = null;
    this.driveFileId = null;
    try {
      localStorage.removeItem('smartnotes_gdrive_connected');
      localStorage.removeItem('smartnotes_gdrive_token');
      localStorage.removeItem('smartnotes_gdrive_expires_at');
      localStorage.removeItem('smartnotes_gdrive_user');
      localStorage.removeItem('smartnotes_gdrive_file_id');
      localStorage.removeItem('smartnotes_cached_notes');
      localStorage.removeItem('smartnotes_cached_categories');
    } catch {}
    this.notes = [];
    this.updateGoogleSyncUI('disconnected');
    this.updateSyncIndicators();
    this.render();
  }

  updateGoogleSyncUI(state, extraText = '') {
    if (!this.syncDot) return;

    if (state === 'connected') {
      this.syncDot.className = 'sync-dot connected';
      this.syncStatusText.textContent = 'Sincronizado';
      const userLabel = this.driveUser ? (this.driveUser.email || this.driveUser.name) : 'Google Drive';
      this.syncFolderText.textContent = (this.driveUser && this.driveUser.email) ? `👤 ${this.driveUser.email}` : '📁 SmartNotes / notas.json';
      this.syncFolderText.title = `📁 SmartNotes / notas.json — Conectado como ${userLabel}`;
      if (this.connectDriveBtn) this.connectDriveBtn.style.display = 'none';
      if (this.disconnectDriveBtn) this.disconnectDriveBtn.style.display = 'inline-flex';
      if (this.driveConnectedActions) this.driveConnectedActions.style.display = 'flex';
    } else if (state === 'saving') {
      this.syncDot.className = 'sync-dot pending';
      this.syncStatusText.textContent = 'Guardando...';
      this.syncFolderText.textContent = 'Subiendo a Drive...';
    } else if (state === 'syncing') {
      this.syncDot.className = 'sync-dot pending';
      this.syncStatusText.textContent = 'Conectando...';
      this.syncFolderText.textContent = extraText || 'Sincronizando notas...';
      if (this.connectDriveBtn) this.connectDriveBtn.style.display = 'none';
      if (this.disconnectDriveBtn) this.disconnectDriveBtn.style.display = 'none';
      if (this.driveConnectedActions) this.driveConnectedActions.style.display = 'none';
    } else if (state === 'reconnect') {
      this.syncDot.className = 'sync-dot pending';
      this.syncStatusText.textContent = 'Reconectar';
      const userLabel = this.driveUser ? (this.driveUser.email || this.driveUser.name) : '';
      this.syncFolderText.textContent = userLabel ? `Sesión pausada (${userLabel})` : (extraText || 'Sesión expirada');
      if (this.connectDriveBtn) this.connectDriveBtn.style.display = 'flex';
      if (this.connectDriveBtnLabel) this.connectDriveBtnLabel.textContent = 'Reconectar con Google';
      if (this.disconnectDriveBtn) this.disconnectDriveBtn.style.display = 'inline-flex';
      if (this.driveConnectedActions) this.driveConnectedActions.style.display = 'flex';
    } else {
      // disconnected
      this.syncDot.className = 'sync-dot';
      this.syncStatusText.textContent = 'Desconectado';
      this.syncFolderText.textContent = extraText || 'Inicia sesión con tu cuenta';
      if (this.connectDriveBtn) this.connectDriveBtn.style.display = 'flex';
      if (this.connectDriveBtnLabel) this.connectDriveBtnLabel.textContent = 'Conectar con Google';
      if (this.disconnectDriveBtn) this.disconnectDriveBtn.style.display = 'none';
      if (this.driveConnectedActions) this.driveConnectedActions.style.display = 'none';
    }

    this.updateSyncIndicators();
  }

  // --- Modal de Recuperación de Versiones e Historial ---
  async openRecoveryModal() {
    this.recoveryModal.classList.add('active');
    this.recoveryModal.setAttribute('aria-hidden', 'false');
    this.recoveryListContainer.innerHTML = `
      <div style="text-align: center; padding: 2rem; color: var(--text-muted);">
        <span style="font-size: 1.5rem; display: block; margin-bottom: 0.5rem;">⏳</span>
        Buscando versiones e historial en Google Drive y almacenamiento local...
      </div>
    `;

    const recoveryOptions = [];

    // 1. Copias de seguridad locales
    try {
      const backupLatestStr = localStorage.getItem('smartnotes_backup_latest');
      if (backupLatestStr) {
        const backupLatest = JSON.parse(backupLatestStr);
        if (backupLatest && Array.isArray(backupLatest.notes) && backupLatest.notes.length) {
          recoveryOptions.push({
            type: 'local',
            label: `💾 Copia Local Reciente (${backupLatest.notes.length} notas)`,
            date: backupLatest.timestamp ? new Date(backupLatest.timestamp).toLocaleString() : 'Reciente',
            notes: backupLatest.notes,
            categories: backupLatest.categories || []
          });
        }
      }

      const backupPrevStr = localStorage.getItem('smartnotes_backup_prev');
      if (backupPrevStr) {
        const parsedPrev = JSON.parse(backupPrevStr);
        if (Array.isArray(parsedPrev) && parsedPrev.length) {
          recoveryOptions.push({
            type: 'local',
            label: `💾 Copia Local Previa (${parsedPrev.length} notas)`,
            date: 'Sesión anterior',
            notes: parsedPrev,
            categories: []
          });
        }
      }
    } catch (e) {
      console.warn('Error leyendo backups locales:', e);
    }

    // 2. Revisiones de Google Drive (API v3)
    if (this.driveAccessToken && this.driveFileId) {
      try {
        const revRes = await fetch(
          `https://www.googleapis.com/drive/v3/files/${this.driveFileId}/revisions?fields=revisions(id,modifiedTime,size)&pageSize=10`,
          { headers: { Authorization: `Bearer ${this.driveAccessToken}` } }
        );
        if (revRes.ok) {
          const revData = await revRes.json();
          if (revData.revisions && revData.revisions.length) {
            const sortedRevs = [...revData.revisions].reverse();
            sortedRevs.forEach((rev, idx) => {
              const dateStr = rev.modifiedTime ? new Date(rev.modifiedTime).toLocaleString() : `Revisión ${rev.id}`;
              const sizeKb = rev.size ? `${(rev.size / 1024).toFixed(1)} KB` : '';
              recoveryOptions.push({
                type: 'drive_revision',
                revisionId: rev.id,
                label: `☁️ Versión en Drive ${idx === 0 ? '(Última subida)' : `(#${sortedRevs.length - idx})`}`,
                date: `${dateStr} ${sizeKb ? `• ${sizeKb}` : ''}`
              });
            });
          }
        }
      } catch (e) {
        console.warn('Error obteniendo revisiones de Drive:', e);
      }
    }

    if (recoveryOptions.length === 0) {
      this.recoveryListContainer.innerHTML = `
        <div style="text-align: center; padding: 1.5rem; color: var(--text-muted);">
          No se encontraron versiones históricas disponibles en este momento.
        </div>
      `;
      return;
    }

    this.recoveryListContainer.innerHTML = recoveryOptions
      .map(
        (opt, idx) => `
        <div class="recovery-item" style="display: flex; justify-content: space-between; align-items: center; background: var(--bg-card); border: 1px solid var(--border-color); padding: 0.75rem 1rem; border-radius: 8px;">
          <div>
            <div style="font-weight: 600; font-size: 0.9rem; color: var(--text-main);">${this.escapeHTML(opt.label)}</div>
            <div style="font-size: 0.78rem; color: var(--text-muted); margin-top: 2px;">${this.escapeHTML(opt.date)}</div>
          </div>
          <button class="btn btn-restore-opt" data-opt-idx="${idx}" style="font-size: 0.8rem; padding: 0.35rem 0.75rem;">
            Restaurar
          </button>
        </div>
      `
      )
      .join('');

    this.recoveryListContainer.querySelectorAll('.btn-restore-opt').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const idx = parseInt(btn.dataset.optIdx, 10);
        const selected = recoveryOptions[idx];
        await this.handleRestoreOption(selected);
      });
    });
  }

  closeRecoveryModal() {
    this.recoveryModal.classList.remove('active');
    this.recoveryModal.setAttribute('aria-hidden', 'true');
  }

  async handleRestoreOption(option) {
    if (!option) return;

    try {
      let notesToRestore = [];
      let categoriesToRestore = [];

      if (option.type === 'local') {
        notesToRestore = option.notes || [];
        categoriesToRestore = option.categories || [];
      } else if (option.type === 'drive_revision') {
        this.showSyncToast('Descargando versión histórica de Google Drive...');
        const res = await fetch(`https://www.googleapis.com/drive/v3/files/${this.driveFileId}/revisions/${option.revisionId}?alt=media`, {
          headers: { Authorization: `Bearer ${this.driveAccessToken}` }
        });
        if (!res.ok) throw new Error('No se pudo descargar la revisión: ' + res.statusText);
        const text = await res.text();
        const parsed = JSON.parse(text);
        if (Array.isArray(parsed)) {
          notesToRestore = parsed;
        } else if (parsed && typeof parsed === 'object') {
          if (Array.isArray(parsed.notes)) notesToRestore = parsed.notes;
          if (Array.isArray(parsed.categories)) categoriesToRestore = parsed.categories;
        }
      }

      if (!notesToRestore.length) {
        await this.showAlert({
          title: 'Versión Vacía',
          message: 'Esta versión histórica no contenía notas para restaurar.',
          icon: 'ℹ️'
        });
        return;
      }

      // Fusión inteligente: las notas actuales se preservan y las de la versión se recuperan
      this.notes = this.mergeNotes(this.notes, notesToRestore);
      if (categoriesToRestore.length) {
        this.categories = this.mergeCategories(this.categories, categoriesToRestore);
      }

      this.closeRecoveryModal();
      this.populateCategoryOptions();
      this.renderSidebarCategories();
      this.cacheLocalData();
      this.render();

      await this.saveData({ immediate: true });

      await this.showAlert({
        title: '¡Notas Recuperadas!',
        message: `Se han restaurado y fusionado con éxito las notas de "${option.label}". Tus notas están ahora a salvo y sincronizadas.`,
        icon: '🎉'
      });
    } catch (err) {
      console.error('Error restaurando versión:', err);
      await this.showAlert({
        title: 'Error de Recuperación',
        message: 'No se pudo restaurar esta versión:\n' + err.message,
        icon: '⚠️'
      });
    }
  }

  getFilteredAndSortedNotes() {
    const todayStr = new Date().toISOString().split('T')[0];

    let result = this.notes.filter((note) => {
      // Filtro de categoría (Sidebar)
      const matchesCategory =
        this.activeCategoryFilter === 'all' ||
        note.category.toLowerCase() === this.activeCategoryFilter.toLowerCase();

      // Filtro de estado (Sidebar)
      let matchesStatus = true;
      if (this.statusFilter === 'pending') {
        matchesStatus = !note.is_completed;
      } else if (this.statusFilter === 'completed') {
        matchesStatus = note.is_completed;
      } else if (this.statusFilter === 'overdue') {
        matchesStatus = !note.is_completed && note.due_date && note.due_date < todayStr;
      }

      // Filtro de búsqueda
      const matchesSearch =
        !this.searchQuery ||
        note.title.toLowerCase().includes(this.searchQuery) ||
        (note.content && note.content.toLowerCase().includes(this.searchQuery));

      return matchesCategory && matchesStatus && matchesSearch;
    });

    // Ordenación
    result.sort((a, b) => {
      if (this.currentSort === 'newest') {
        return new Date(b.created_at) - new Date(a.created_at);
      }
      if (this.currentSort === 'oldest') {
        return new Date(a.created_at) - new Date(b.created_at);
      }
      if (this.currentSort === 'az') {
        return a.title.localeCompare(b.title);
      }
      if (this.currentSort === 'due_date') {
        if (!a.due_date) return 1;
        if (!b.due_date) return -1;
        return a.due_date.localeCompare(b.due_date);
      }
      if (this.currentSort === 'urgency') {
        const isAUrgent = a.category.toLowerCase() === 'urgente';
        const isBUrgent = b.category.toLowerCase() === 'urgente';
        if (isAUrgent && !isBUrgent) return -1;
        if (!isAUrgent && isBUrgent) return 1;
        return 0;
      }
      return 0;
    });

    return result;
  }

  updateStats() {
    const todayStr = new Date().toISOString().split('T')[0];
    const total = this.notes.length;
    const completed = this.notes.filter((n) => n.is_completed).length;
    const pending = total - completed;
    const overdue = this.notes.filter(
      (n) => !n.is_completed && n.due_date && n.due_date < todayStr
    ).length;

    this.totalNotesEl.textContent = total;
    this.pendingNotesEl.textContent = pending;
    this.completedNotesEl.textContent = completed;
    this.overdueNotesEl.textContent = overdue;
  }

  getCategoryColor(catName) {
    const cat = this.categories.find((c) => c.name.toLowerCase() === catName.toLowerCase());
    return cat ? cat.color : '#94a3b8';
  }

  formatDate(isoString) {
    try {
      const date = new Date(isoString);
      return date.toLocaleDateString('es-ES', {
        day: '2-digit',
        month: 'short'
      });
    } catch {
      return '';
    }
  }

  formatDueDate(dateStr) {
    if (!dateStr) return '';
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      const [year, month, day] = parts;
      return `${day}/${month}/${year.slice(-2)}`;
    }
    return dateStr;
  }

  initPWA() {
    // La instalación de la PWA se realiza directamente desde el menú nativo del navegador (Chrome, Edge, Safari, Samsung Internet)
    window.addEventListener('appinstalled', () => {
      console.log('[PWA] SmartNotes instalada con éxito en el dispositivo.');
    });
  }

  refreshFavicon() {
    try {
      const v = 'v=' + Date.now();
      const links = document.querySelectorAll("link[rel*='icon']");
      links.forEach((l) => {
        const href = l.getAttribute('href');
        if (href && !href.startsWith('data:')) {
          const clean = href.split('?')[0];
          l.setAttribute('href', `${clean}?${v}`);
        }
      });
    } catch (e) {}
  }

  escapeHTML(str) {
    return (str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  render() {
    this.updateStats();

    // Si Google Drive no está conectado (y no está restaurando sesión ni mostrando caché offline de escritorio), mostrar tarjeta para conectar
    if (!this.driveAccessToken && !(this.isTauriDesktop() && (this.isRestoringDesktopSession || this.isDesktopOfflineCache) && this.notes.length > 0)) {
      this.currentFilterTitle.innerHTML = `<span>Sincronización en la Nube</span>`;
      this.currentFilterCount.textContent = '';

      this.notesGrid.innerHTML = `
        <div class="folder-state-card">
          <div class="folder-state-icon">☁️</div>
          <h3 class="folder-state-title">Sincroniza tus notas con Google Drive</h3>
          <p class="folder-state-desc">
            Tus notas y tareas se guardan de forma privada y cifrada en tu cuenta personal de Google Drive (en la carpeta <code>SmartNotes / notas.json</code>).<br>
            Accede a ellas desde tu ordenador o tu móvil con total seguridad y privacidad.
          </p>
          <button class="folder-state-btn" id="mainConnectDriveBtn">
            <span>🟢</span> Conectar con Google Drive
          </button>
        </div>
      `;

      const connBtn = document.getElementById('mainConnectDriveBtn');
      if (connBtn) connBtn.addEventListener('click', () => this.handleConnectGoogleDrive());
      return;
    }

    const filtered = this.getFilteredAndSortedNotes();
    const todayStr = new Date().toISOString().split('T')[0];

    // Actualizar barra de título de filtro activo y chips interactivos
    let filterName = 'Todas las notas';
    let statusLabel = '';
    if (this.statusFilter === 'pending') { filterName = 'Notas Pendientes'; statusLabel = 'Pendientes'; }
    if (this.statusFilter === 'completed') { filterName = 'Notas Completadas'; statusLabel = 'Completadas'; }
    if (this.statusFilter === 'overdue') { filterName = 'Notas Vencidas'; statusLabel = 'Vencidas'; }

    let chipsHtml = '';
    if (this.statusFilter !== 'all') {
      chipsHtml += `
        <span class="active-chip">
          Vista: ${statusLabel}
          <button class="btn-remove-chip" id="clearStatusChip" title="Ver todas las notas">✕</button>
        </span>
      `;
    }
    if (this.activeCategoryFilter !== 'all') {
      chipsHtml += `
        <span class="active-chip">
          🏷️ ${this.escapeHTML(this.activeCategoryFilter)}
          <button class="btn-remove-chip" id="clearCatChip" title="Quitar filtro de categoría">✕</button>
        </span>
      `;
    }

    this.currentFilterTitle.innerHTML = `<span>${filterName}</span> ${chipsHtml}`;
    this.currentFilterCount.textContent = `(${filtered.length} ${filtered.length === 1 ? 'nota' : 'notas'})`;

    // Listeners para quitar chips de filtros
    const clearCatBtn = document.getElementById('clearCatChip');
    if (clearCatBtn) {
      clearCatBtn.addEventListener('click', () => {
        this.activeCategoryFilter = 'all';
        this.renderSidebarCategories();
        this.render();
      });
    }

    const clearStatusBtn = document.getElementById('clearStatusChip');
    if (clearStatusBtn) {
      clearStatusBtn.addEventListener('click', () => {
        this.statusFilter = 'all';
        this.navItems.forEach((n) => n.classList.remove('active'));
        const allNav = document.querySelector('.nav-item[data-status-filter="all"]');
        if (allNav) allNav.classList.add('active');
        this.render();
      });
    }

    if (filtered.length === 0) {
      let msg = 'No se encontraron notas con el filtro o búsqueda actual.';
      if (this.statusFilter === 'pending') msg = '¡Genial! No tienes tareas pendientes.';
      if (this.statusFilter === 'completed') msg = 'Aún no has completado ninguna tarea.';
      if (this.statusFilter === 'overdue') msg = '¡Perfecto! No tienes tareas atrasadas.';

      this.notesGrid.innerHTML = `
        <div class="empty-state">
          <div class="empty-state-icon">📋</div>
          <p>${msg}</p>
        </div>
      `;
      return;
    }

    this.notesGrid.innerHTML = filtered
      .map((note) => {
        const completedClass = note.is_completed ? 'completed' : '';
        const catColor = this.getCategoryColor(note.category);

        let dueDateHtml = '';
        if (note.due_date) {
          let badgeClass = 'due-future';
          const shortDate = this.formatDueDate(note.due_date);
          let iconSvg = `
            <svg class="badge-icon-svg" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2"></rect>
              <line x1="16" y1="2" x2="16" y2="6"></line>
              <line x1="8" y1="2" x2="8" y2="6"></line>
              <line x1="3" y1="10" x2="21" y2="10"></line>
            </svg>
          `;
          let label = shortDate;
          if (!note.is_completed) {
            if (note.due_date < todayStr) {
              badgeClass = 'due-overdue';
              iconSvg = `
                <svg class="badge-icon-svg" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="10"></circle>
                  <line x1="12" y1="8" x2="12" y2="12"></line>
                  <line x1="12" y1="16" x2="12.01" y2="16"></line>
                </svg>
              `;
              label = shortDate;
            } else if (note.due_date === todayStr) {
              badgeClass = 'due-today';
              iconSvg = `
                <svg class="badge-icon-svg" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="12" cy="12" r="10"></circle>
                  <polyline points="12 6 12 12 16 14"></polyline>
                </svg>
              `;
              label = `Hoy ${shortDate}`;
            }
          }
          const tooltip = note.due_date < todayStr && !note.is_completed
            ? `Vencida (${shortDate})`
            : (note.due_date === todayStr && !note.is_completed ? `Vence hoy (${shortDate})` : `Fecha límite: ${shortDate}`);
          dueDateHtml = `<span class="due-badge ${badgeClass}" title="${tooltip}">${iconSvg}<span>${label}</span></span>`;
        }

        const dueListHtml = dueDateHtml ? `<span class="note-due-list-wrap">${dueDateHtml}</span>` : '';
        const dueGridHtml = dueDateHtml ? `<div class="note-due-grid-wrap">${dueDateHtml}</div>` : '';

        let syncBadgeHtml = '';
        if (note.sync_status === 'pending') {
          syncBadgeHtml = `<span class="sync-badge-pill pending" title="Guardada en este dispositivo, pendiente de sincronizar con Google Drive">☁️⏳ Pendiente</span>`;
        } else if (note.sync_status === 'error') {
          syncBadgeHtml = `<span class="sync-badge-pill error" title="Error de sincronización con Google Drive. Toca la nube para reintentar">☁️⚠️ Error</span>`;
        } else if (note.sync_status === 'synced') {
          syncBadgeHtml = `<span class="sync-badge-pill synced" title="Sincronizada con Google Drive">☁️✓ En la nube</span>`;
        }

        return `
          <div class="note-card ${completedClass}" data-id="${note.id}">
            <div class="note-header">
              <div class="note-title-wrap">
                <!-- Checkbox cuadrado moderno -->
                <button 
                  class="circle-check-btn" 
                  title="${note.is_completed ? 'Marcar como pendiente' : 'Marcar como completada'}"
                >
                  <span>✓</span>
                </button>
                <!-- Categoría visible al inicio en modo fila única -->
                <span class="badge note-badge-row" style="background: ${catColor}22; color: ${catColor}; border: 1px solid ${catColor}44;">
                  ${this.escapeHTML(note.category)}
                </span>
                <!-- Fecha límite a continuación de la categoría en vista lista -->
                ${dueListHtml}
                <!-- Bloque interactivo de texto para fila única y cuadrícula -->
                <div class="note-text-flow" title="Haz clic para ver el detalle completo">
                  <h3 class="note-title" title="${this.escapeHTML(note.title)}">${this.escapeHTML(note.title)}</h3>
                  <span class="note-desc-sep">—</span>
                  <span class="note-content-inline" title="${this.escapeHTML(note.content || '')}">
                    ${this.escapeHTML(note.content || 'Sin descripción adicional.')}
                  </span>
                </div>
                <!-- Insignia de sincronización en modo fila única -->
                ${syncBadgeHtml ? `<span class="note-sync-row-wrap">${syncBadgeHtml}</span>` : ''}
              </div>
              <!-- Fecha visible arriba a la derecha en cuadrícula normal -->
              ${dueGridHtml}
            </div>
            <!-- Cuerpo multilínea (visible en cuadrícula normal) -->
            <div class="note-body" title="Haz clic para ver el detalle completo">
              <p class="note-content">${this.escapeHTML(note.content || 'Sin descripción adicional.')}</p>
            </div>
            <div class="note-footer">
              <div class="note-footer-meta">
                <span class="badge note-badge-card" style="background: ${catColor}22; color: ${catColor}; border: 1px solid ${catColor}44;">
                  ${this.escapeHTML(note.category)}
                </span>
                ${syncBadgeHtml}
              </div>
              <div class="card-actions">
                <button class="btn-action btn-detail" title="Ver detalle completo">
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/>
                    <circle cx="12" cy="12" r="3"/>
                  </svg>
                </button>
                <button class="btn-action btn-edit" title="Editar nota">
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>
                    <path d="m15 5 4 4"/>
                  </svg>
                </button>
                <button class="btn-action btn-delete delete" title="Eliminar nota">
                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                    <path d="M3 6h18"/>
                    <path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/>
                    <path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>
                    <line x1="10" y1="11" x2="10" y2="17"/>
                    <line x1="14" y1="11" x2="14" y2="17"/>
                  </svg>
                </button>
                <!-- Tirador para redimensionar todas las notas al arrastrar integrado en la misma fila -->
                <div class="card-resize-handle" title="Arrastra para cambiar el tamaño estándar de todas las notas">
                  <svg viewBox="0 0 14 14" width="10" height="10">
                    <path d="M12 2 L2 12 M12 6 L6 12 M12 10 L10 12" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
                  </svg>
                </div>
              </div>
            </div>
          </div>
        `;
      })
      .join('');

    this.updateCardSizeResetButton();
    this.checkSingleRowLayout();

    // Listeners interactivos
    this.notesGrid.querySelectorAll('.note-card').forEach((card) => {
      const noteId = card.dataset.id;
      card.querySelector('.circle-check-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleNoteStatus(noteId);
      });
      // Ver detalle al hacer clic en el botón o en el cuerpo de la nota
      card.querySelector('.btn-detail').addEventListener('click', (e) => {
        e.stopPropagation();
        this.openDetailModal(noteId);
      });
      card.querySelector('.note-body').addEventListener('click', () => {
        this.openDetailModal(noteId);
      });
      const textFlow = card.querySelector('.note-text-flow');
      if (textFlow) {
        textFlow.addEventListener('click', () => {
          this.openDetailModal(noteId);
        });
      }
      card.querySelector('.btn-edit').addEventListener('click', (e) => {
        e.stopPropagation();
        this.openEditModal(noteId);
      });
      card.querySelector('.btn-delete').addEventListener('click', (e) => {
        e.stopPropagation();
        this.deleteNote(noteId);
      });
      const resizeHandle = card.querySelector('.card-resize-handle');
      if (resizeHandle) {
        resizeHandle.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          e.preventDefault();
          this.startResizingCards(e, card);
        });
      }
    });

    this.updateSyncIndicators();
  }
}

// Inicializar al cargar el DOM
window.addEventListener('DOMContentLoaded', () => {
  new NotesApp();
});

// Registro de Service Worker para PWA (Instalación en Móvil y Escritorio, excluido en app Tauri)
if (!window.__TAURI__ && 'serviceWorker' in navigator && (window.location.protocol.startsWith('http') || window.location.protocol.startsWith('https'))) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then((reg) => {
        console.log('[PWA] Service Worker registrado en:', reg.scope);
      })
      .catch((err) => {
        console.warn('[PWA] Error registrando Service Worker:', err);
      });
  });
}
