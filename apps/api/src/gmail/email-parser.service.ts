import { Injectable } from '@nestjs/common';
import { ApplicationStatus } from '@prisma/client';

interface ParsedEmail {
  detectedStatus: ApplicationStatus | null;
  companyHint: string | null;
  role: string | null;
  shouldCreate: boolean;
  urlJob: string | null;
}

@Injectable()
export class EmailParserService {
  private isApplicationConfirmation(
    subject: string,
    snippet: string,
    body = '',
  ): boolean {
    const text = `${subject} ${snippet} ${body.slice(0, 2000)}`;

    const confirmationPatterns = [
      /se ha enviado tu solicitud a\b/i,
      /your application was sent to\b/i,
      /thanks for applying to\b/i,
      /thank you for applying to\b/i,
      /thank you for your application to\b/i,
      /hemos recibido tu solicitud (?:para|a)\b/i,
      /hemos recibido tu postulación (?:para|a)\b/i,
      /gracias por postularte a\b/i,
      /your application has been submitted/i,
      /^application to .+ successfully submitted$/i,
      /tu postulación (?:ha sido|fue) enviada/i,
      /postulación enviada con éxito/i,
    ];

    const subjectIndicatesApplication =
      /^(thanks for applying|thank you for applying)[.!]?$/i.test(
        subject.trim(),
      ) ||
      /^application to .+ successfully submitted$/i.test(subject.trim());

    const snippetConfirmsReceipt =
      /we have received your application/i.test(snippet) ||
      /your application has been submitted/i.test(snippet) ||
      /te postulaste con éxito/i.test(snippet);

    if (subjectIndicatesApplication && snippetConfirmsReceipt) {
      return true;
    }
    return confirmationPatterns.some((pattern) => pattern.test(text));
  }
  parse(
    from: string,
    subject: string,
    snippet: string,
    body: string,
  ): ParsedEmail {
    const subjectLower = subject.toLowerCase();
    const snippetLower = snippet.toLowerCase();
    const full = `${subjectLower} ${snippetLower}`;

    // NEW APPLICATION — explicit application confirmation
    if (this.isApplicationConfirmation(subject, snippet, body)) {
      const company = this.extractCompanyFromSubject(subject);
      const role = this.extractRoleFromBody(body);

      return {
        detectedStatus: 'APPLIED',
        companyHint: company,
        role,
        shouldCreate: true,
        urlJob: this.extractJobUrl(body),
      };
    }
    // OFFER
    if (
      full.includes('nos complace ofrecerte') ||
      full.includes('pleased to offer') ||
      full.includes('oferta de trabajo') ||
      full.includes('job offer') ||
      full.includes('we would like to offer')
    ) {
      return {
        detectedStatus: 'OFFER',
        companyHint: this.extractCompany(from, subject),
        role: null,
        shouldCreate: false,
        urlJob: null,
      };
    }

    // REJECTED
    if (
      full.includes('no continuaremos') ||
      full.includes('no hemos seleccionado') ||
      full.includes('we will not be moving forward') ||
      full.includes('not selected') ||
      full.includes('lamentamos informarte') ||
      full.includes('we regret to inform you')
    ) {  
      return {
        detectedStatus: 'REJECTED',
        companyHint: this.extractCompany(from, subject),
        role: null,
        shouldCreate: false,
        urlJob: null,
      };
    }

    // INTERVIEW
    if (
      full.includes('invitación a entrevista') ||
      full.includes('invitacion a entrevista') ||
      full.includes('interview invitation') ||
      full.includes('invitation to interview') ||
      full.includes('nos gustaría conocerte') ||
      full.includes('agendar una llamada') ||
      full.includes('schedule a call') ||
      full.includes('avanzaste') ||
      full.includes('next step') ||
      full.includes('siguiente paso')
    ) {
      return {
        detectedStatus: 'INTERVIEW',
        companyHint: this.extractCompany(from, subject),
        role: null,
        shouldCreate: false,
        urlJob: null,
      };
    }

    // ASSESSMENT
    if (
      full.includes('assessment') ||
      full.includes('prueba técnica') ||
      full.includes('prueba tecnica') ||
      full.includes('technical test') ||
      full.includes('technical assessment') ||
      full.includes('desafío técnico') ||
      full.includes('desafio tecnico')
    ) {
      return {
        detectedStatus: 'ASSESSMENT',
        companyHint: this.extractCompany(from, subject),
        role: null,
        shouldCreate: false,
        urlJob: null,
      };
    }

    return {
      detectedStatus: null,
      companyHint: null,
      role: null,
      shouldCreate: false,
      urlJob: null,
    };
  }

  private extractCompanyFromSubject(subject: string): string | null {
    const patterns = [
      /se ha enviado tu solicitud a\s+(.+?)$/i,
      /your application was sent to\s+(.+?)$/i,
      /thanks for applying to\s+(.+?)$/i,
      /thank you for applying to\s+(.+?)$/i,
      /thank you for your application to\s+(.+?)$/i,
      /hemos recibido tu solicitud (?:para|a)\s+(.+?)$/i,
      /hemos recibido tu postulación (?:para|a)\s+(.+?)$/i,
      /gracias por postularte a\s+(.+?)$/i,
      /^application to (.+?) successfully submitted$/i,
    ];

    for (const pattern of patterns) {
      const match = subject.match(pattern);

      if (match?.[1]) {
        return match[1].trim().replace(/[.!?]+$/, '');
      }
    }

    return null;
  }

  private extractCompany(from: string, subject: string): string | null {
    const subjectPatterns = [
      /en\s+(.+?)\s+(fue|ha|está)/i,
      /at\s+(.+?)\s+(has|is|was)/i,
      /from\s+(.+?)[\s,]/i,
    ];

    for (const pattern of subjectPatterns) {
      const match = subject.match(pattern);

      if (match?.[1]) {
        return match[1].trim();
      }
    }

    const fromName = from.match(/^([^<@]+)/)?.[1]?.trim();

    if (!fromName) return null;

    const departmentSuffixes = [
      ' talent acquisition',
      ' talent',
      ' recruiting',
      ' recruitment',
      ' human resources',
      ' hr',
      ' careers',
      ' hiring',
      ' people team',
    ];

    const normalizedName = fromName.replace(
      new RegExp(`(${departmentSuffixes.join('|')})$`, 'i'),
      '',
    ).trim();

    const genericNames = [
      'noreply',
      'no-reply',
      'notifications',
      'jobs',
      'careers',
    ];

    if (
      genericNames.some(
        (name) => normalizedName.toLowerCase() === name,
      )
    ) {
      return null;
    }

    return normalizedName || null;
  }

  private extractRoleFromBody(body: string): string | null {
    const lines = body
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

    const confirmationPatterns = [
      /^(se ha enviado tu solicitud a|your application was sent to)\b/i,
      /^your application has been submitted[!.]?$/i,
    ];

    const confirmationIndex = lines.findIndex((line) =>
      confirmationPatterns.some((pattern) => pattern.test(line)),
    );

    if (confirmationIndex !== -1) {
      const next = lines[confirmationIndex + 1];
      if (next && !/^(if there's a match|si hay una coincidencia)/i.test(next)) {
        return next;
      }
    }

    // Wellfound: "Senior Backend Engineer, Security Automation Intuition Machines · ..."
    const wellfoundRole = body.match(
      /(?:email introduction\.\s*)([^\n·]+?)(?:\s*·|\n|$)/i,
    );
    if (wellfoundRole?.[1]) return wellfoundRole[1].trim();

    // Fallback genérico
    const genericRole = body.match(
      /(?:for|para) (?:the )?([^\n]+?) (?:position|role|puesto)/i,
    );
    if (genericRole?.[1]) return genericRole[1].trim();

    return null;
  }

  private extractJobUrl(body: string): string | null {
    const match = body.match(
      /https:\/\/www\.linkedin\.com\/comm\/jobs\/view\/[^\s]+/,
    );

    return match?.[0] ?? null;
  }

}
