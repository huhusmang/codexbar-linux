import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

export default class CodexBarPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();

        const page = new Adw.PreferencesPage();
        const group = new Adw.PreferencesGroup({
            title: 'Codex Bar',
            description: 'Configure how the GNOME top bar widget fetches and refreshes Codex usage.',
        });

        const intervalAdjustment = new Gtk.Adjustment({
            lower: 30,
            upper: 3600,
            step_increment: 30,
            page_increment: 60,
            value: settings.get_int('refresh-interval'),
        });
        const intervalRow = new Adw.SpinRow({
            title: 'Refresh interval',
            subtitle: 'Seconds between usage refreshes',
            adjustment: intervalAdjustment,
        });
        settings.bind('refresh-interval', intervalRow, 'value', Gio.SettingsBindFlags.DEFAULT);

        group.add(intervalRow);
        page.add(group);
        window.add(page);
    }
}
