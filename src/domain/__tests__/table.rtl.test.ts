import { I18nManager } from "react-native";

// Every rule of the Table holds in Hebrew too, where the page fills from the right.
(I18nManager as { isRTL: boolean }).isRTL = true;
require("./table.test");

export {};
