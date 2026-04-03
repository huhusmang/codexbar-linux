import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import {loadUsageStatus, formatResetsIn, formatUpdatedAgo} from './codexUsage.js';

const Indicator = GObject.registerClass(
class Indicator extends PanelMenu.Button {
    _init(extension) {
        super._init(0.5, 'Codex Bar');

        this._extension = extension;
        this._settings = extension.getSettings();
        this._refreshSourceId = 0;
        this._refreshInFlight = false;
        this._lastSuccess = null;
        this._lastError = null;

        // Top bar label
        this._label = new St.Label({
            text: 'S:... W:...',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this.add_child(this._label);

        // Menu container
        this._container = new St.BoxLayout({
            vertical: true,
            style_class: 'codex-menu-container',
        });

        // Header section
        this._headerBox = new St.BoxLayout({
            vertical: true,
            style_class: 'codex-header',
        });
        const headerTopRow = new St.BoxLayout({
            x_expand: true,
        });
        this._productLabel = new St.Label({
            text: 'Codex',
            style_class: 'codex-product-name',
        });
        this._planLabel = new St.Label({
            text: '',
            style_class: 'codex-plan-badge',
            visible: false,
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
            y_align: Clutter.ActorAlign.CENTER,
        });
        headerTopRow.add_child(this._productLabel);
        headerTopRow.add_child(this._planLabel);
        this._updatedLabel = new St.Label({
            text: 'Updated --',
            style_class: 'codex-updated-time',
        });
        this._headerBox.add_child(headerTopRow);
        this._headerBox.add_child(this._updatedLabel);
        this._container.add_child(this._headerBox);

        // Session (primary) section
        this._primarySection = this._buildUsageSection('Session');
        this._container.add_child(this._primarySection.box);

        // Weekly (secondary) section
        this._secondarySection = this._buildUsageSection('Weekly');
        this._container.add_child(this._secondarySection.box);

        // Credits section
        this._creditsBox = new St.BoxLayout({
            vertical: true,
            style_class: 'codex-credits-section',
            visible: false,
        });
        this._creditsTitle = new St.Label({
            text: 'Credits',
            style_class: 'codex-section-title',
        });
        this._creditsBox.add_child(this._creditsTitle);
        const creditsDataRow = new St.BoxLayout({
            style_class: 'codex-data-row',
            x_expand: true,
        });
        this._creditsStatusLabel = new St.Label({
            text: '',
            style_class: 'codex-data-label',
        });
        this._creditsBalanceLabel = new St.Label({
            text: '',
            style_class: 'codex-data-value',
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
        });
        creditsDataRow.add_child(this._creditsStatusLabel);
        creditsDataRow.add_child(this._creditsBalanceLabel);
        this._creditsBox.add_child(creditsDataRow);
        this._container.add_child(this._creditsBox);

        // Error label (hidden by default)
        this._errorLabel = new St.Label({
            text: '',
            style_class: 'codex-error-text',
            visible: false,
        });
        this._container.add_child(this._errorLabel);

        // Loading label (shown initially)
        this._loadingLabel = new St.Label({
            text: 'Loading...',
            style_class: 'codex-loading-text',
        });
        this._container.add_child(this._loadingLabel);

        // Add container to menu via a PopupBaseMenuItem
        const menuItem = new PopupMenu.PopupBaseMenuItem({
            reactive: false,
            can_focus: false,
        });
        menuItem.add_child(this._container);
        this.menu.addMenuItem(menuItem);

        // Separator + Refresh button
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._refreshItem = new PopupMenu.PopupMenuItem('Refresh now');
        this._refreshItem.connect('activate', () => {
            void this._refresh();
        });
        this.menu.addMenuItem(this._refreshItem);

        this._settingsChangedId = this._settings.connect('changed', () => {
            this._restartTimer();
            void this._refresh();
        });

        this._restartTimer();
        void this._refresh();
    }

    _buildUsageSection(title) {
        const box = new St.BoxLayout({
            vertical: true,
            style_class: 'codex-usage-section',
            visible: false,
        });

        const titleLabel = new St.Label({
            text: title,
            style_class: 'codex-section-title',
        });
        box.add_child(titleLabel);

        // Progress bar
        const progressContainer = new St.BoxLayout({
            style_class: 'codex-progress-container',
            x_expand: true,
        });
        const progressBar = new St.Widget({
            style_class: 'codex-progress-bar codex-progress-low',
            x_expand: false,
        });
        progressContainer.add_child(progressBar);
        box.add_child(progressContainer);

        // Data row: "X% used" left, "Resets in ..." right
        const dataRow = new St.BoxLayout({
            style_class: 'codex-data-row',
            x_expand: true,
        });
        const usedLabel = new St.Label({
            text: '0% used',
            style_class: 'codex-data-label',
        });
        const resetsLabel = new St.Label({
            text: '',
            style_class: 'codex-data-value',
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
        });
        dataRow.add_child(usedLabel);
        dataRow.add_child(resetsLabel);
        box.add_child(dataRow);

        return {box, titleLabel, progressContainer, progressBar, usedLabel, resetsLabel};
    }

    destroy() {
        if (this._settingsChangedId) {
            this._settings.disconnect(this._settingsChangedId);
            this._settingsChangedId = 0;
        }

        if (this._refreshSourceId) {
            GLib.Source.remove(this._refreshSourceId);
            this._refreshSourceId = 0;
        }

        super.destroy();
    }

    _restartTimer() {
        if (this._refreshSourceId) {
            GLib.Source.remove(this._refreshSourceId);
            this._refreshSourceId = 0;
        }

        const interval = Math.max(30, this._settings.get_int('refresh-interval'));
        this._refreshSourceId = GLib.timeout_add_seconds(
            GLib.PRIORITY_DEFAULT,
            interval,
            () => {
                void this._refresh();
                return GLib.SOURCE_CONTINUE;
            }
        );
    }

    _formatSummary(data, stale) {
        const primaryLeft = data.primary ? Math.round(data.primary.left_percent) : '...';
        const secondaryLeft = data.secondary ? Math.round(data.secondary.left_percent) : '...';
        let text = `S:${primaryLeft}%`;
        if (data.secondary)
            text += ` W:${secondaryLeft}%`;
        if (stale)
            text += ' *';
        return text;
    }

    _renderState() {
        const stale = this._lastError !== null && this._lastSuccess !== null;

        if (this._lastSuccess) {
            this._label.text = this._formatSummary(this._lastSuccess, stale);
            this._loadingLabel.visible = false;

            // Header
            this._updatedLabel.text = formatUpdatedAgo(this._lastSuccess.fetched_at);

            // Primary section
            this._updateUsageSection(
                this._primarySection,
                this._lastSuccess.primary,
                'Session'
            );

            // Secondary section
            this._updateUsageSection(
                this._secondarySection,
                this._lastSuccess.secondary,
                'Weekly'
            );

            // Plan badge
            if (this._lastSuccess.plan_type) {
                this._planLabel.text = this._lastSuccess.plan_type;
                this._planLabel.visible = true;
            } else {
                this._planLabel.visible = false;
            }

            // Credits section
            this._updateCreditsSection(this._lastSuccess.credits);
        } else if (this._lastError) {
            this._label.text = 'S:! W:!';
            this._loadingLabel.visible = false;
            this._primarySection.box.visible = false;
            this._secondarySection.box.visible = false;
            this._planLabel.visible = false;
            this._creditsBox.visible = false;
        } else {
            this._label.text = 'S:... W:...';
            this._loadingLabel.visible = true;
            this._primarySection.box.visible = false;
            this._secondarySection.box.visible = false;
            this._planLabel.visible = false;
            this._creditsBox.visible = false;
        }

        if (this._lastError) {
            this._errorLabel.visible = true;
            this._errorLabel.text = `Error: ${this._lastError}`;
        } else {
            this._errorLabel.visible = false;
        }
    }

    _updateUsageSection(section, data, fallbackTitle) {
        if (!data) {
            section.box.visible = false;
            return;
        }

        section.box.visible = true;
        section.titleLabel.text = data.label ?? fallbackTitle;
        section.usedLabel.text = `${Math.round(data.used_percent)}% used`;
        section.resetsLabel.text = formatResetsIn(data.resets_at);

        // Update progress bar color and width via inline style
        const percent = Math.max(0, Math.min(data.used_percent, 100));
        const colorClass = this._getProgressClass(percent);
        section.progressBar.style_class = `codex-progress-bar ${colorClass}`;
        section.progressBar.set_style(`width: ${Math.max(1, percent)}%;`);
    }

    _getProgressClass(percent) {
        if (percent >= 80)
            return 'codex-progress-high';
        if (percent >= 50)
            return 'codex-progress-medium';
        return 'codex-progress-low';
    }

    _updateCreditsSection(credits) {
        if (!credits || !credits.has_credits) {
            this._creditsBox.visible = false;
            return;
        }

        this._creditsBox.visible = true;

        if (credits.unlimited) {
            this._creditsStatusLabel.text = 'Unlimited';
            this._creditsBalanceLabel.text = '';
        } else if (credits.balance !== null) {
            this._creditsStatusLabel.text = 'Balance';
            this._creditsBalanceLabel.text = `$${credits.balance.toFixed(2)}`;
        } else {
            this._creditsStatusLabel.text = 'Active';
            this._creditsBalanceLabel.text = '';
        }
    }

    async _refresh() {
        if (this._refreshInFlight)
            return;

        this._refreshInFlight = true;
        try {
            const payload = await loadUsageStatus();
            this._lastSuccess = payload;
            this._lastError = null;
            return;
        } catch (error) {
            this._lastError = error.message;
            console.error(`Codex Bar refresh failed: ${error.message}`);
        } finally {
            this._refreshInFlight = false;
            this._renderState();
        }
    }
});

export default class CodexBarExtension extends Extension {
    enable() {
        this._indicator = new Indicator(this);
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    disable() {
        this._indicator?.destroy();
        this._indicator = null;
    }
}
