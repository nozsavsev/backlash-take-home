import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';

const MAX_AGENT_ID = 256;

function hasForbiddenAgentIdChar(s: string): boolean {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    // control chars, forward slash, backslash
    if (c < 32 || c === 47 || c === 92) return true;
  }
  return false;
}

/** Rejects empty, overlong, slash/backslash, or control-character agent ids. */
@Injectable()
export class ParseAgentIdPipe implements PipeTransform<string, string> {
  transform(value: string): string {
    const trimmed = value?.trim() ?? '';
    if (trimmed.length === 0 || trimmed.length > MAX_AGENT_ID) {
      throw new BadRequestException('invalid agentId');
    }
    if (hasForbiddenAgentIdChar(trimmed)) {
      throw new BadRequestException('invalid agentId');
    }
    return trimmed;
  }
}
