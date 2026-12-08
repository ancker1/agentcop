import type { Rule } from '../types.ts';
import { alwaysLoadedBudget, duplicateContent, fileTokenBudget } from './budget.ts';
import { officialRules } from './official.ts';
import { configSyntax, hookConfig, mcpServer, permissionRule } from './config.ts';
import { agentsMdIgnored, conflictingDirectives } from './consistency.ts';
import { skillMissingFile, skillUnreferencedFile } from './packaging.ts';
import { scopeMatchesNothing } from './scope.ts';
import { dangerousInstruction, secret } from './safety.ts';
import { packageManagerMismatch, unknownScript } from './commands.ts';
import { brokenImport, brokenLink } from './links.ts';
import { brokenPathReference } from './paths.ts';
import { emptyFile, legacyCursorrules, unknownDisableRule, frontmatterSyntax, invalidFieldValue, requiredFields, skillName, unknownFrontmatterField, unknownTool } from './structure.ts';
import { emphasisOveruse, vagueInstruction } from './style.ts';
import { cursorRuleActivation, descriptionTrigger, overlappingDescriptions, skillDescription } from './triggering.ts';

export const rules: Rule[] = [
  frontmatterSyntax,
  unknownFrontmatterField,
  requiredFields,
  unknownTool,
  invalidFieldValue,
  skillName,
  emptyFile,
  skillUnreferencedFile,
  legacyCursorrules,
  unknownDisableRule,
  skillDescription,
  descriptionTrigger,
  overlappingDescriptions,
  cursorRuleActivation,
  scopeMatchesNothing,
  fileTokenBudget,
  alwaysLoadedBudget,
  duplicateContent,
  brokenLink,
  brokenPathReference,
  skillMissingFile,
  brokenImport,
  unknownScript,
  packageManagerMismatch,
  conflictingDirectives,
  agentsMdIgnored,
  emphasisOveruse,
  vagueInstruction,
  secret,
  dangerousInstruction,
  configSyntax,
  hookConfig,
  permissionRule,
  mcpServer,
];

/** Every rule by id, the official validators included, so config can set them. */
export const ruleById = new Map([...rules, ...officialRules].map((r) => [r.meta.id, r]));

export { officialRules };
