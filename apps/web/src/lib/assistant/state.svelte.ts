/** The Assistant (RDDu4kBq, behind its flag): whether its panel is open. */
export const assistant = $state({ open: false });

export const toggleAssistant = () => (assistant.open = !assistant.open);
