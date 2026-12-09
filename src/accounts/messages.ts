import { defineMessages } from "@/i18n";

export const accountsMessages = defineMessages(
  {
    title: "Claude accounts",
    notRead: "The accounts could not be read: this terminal waits, so as not to start on another account",
    description: "Each profile is a folder where Claude keeps its login. dummyPlane reads its settings.json, never your login",
    defaultName: "Default",
    defaultHint: "dummyPlane's environment (CLAUDE_CONFIG_DIR or ~/.claude)",
    active: "active",
    use: "Use",
    login: "Log in",
    loginHint: "Opens a Claude terminal with this profile: log in there",
    remove: "Remove",
    removeHint: "Forgets the profile; its folder stays on the disk",
    addTitle: "Add a profile",
    nameLabel: "Name",
    namePlaceholder: "Work",
    folderLabel: "Folder",
    folderPlaceholder: "C:\\Users\\me\\.claude-work",
    add: "Add",
    failed: "Could not change the Claude profiles",
    noProject: "Open a project to place the login terminal",
    close: "Close",
    chipTitle: (folder: string) => `Account: ${folder}`,
  },
);
