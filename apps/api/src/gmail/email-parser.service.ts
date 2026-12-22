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
): boolean {
  const text = `${subject} ${snippet}`;

  const confirmationPatterns = [
      /se ha enviado tu solicitud a\b/i,
      /your application was sent to\b/i,
      /thanks for applying to\b/i,
      /thank you for applying to\b/i,
      /thank you for your application to\b/i,
      /hemos recibido tu solicitud (?:para|a)\b/i,
      /hemos recibido tu postulación (?:para|a)\b/i,
      /gracias por postularte a\b/i,
    ];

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
    if (this.isApplicationConfirmation(subject, snippet)) {
      const company = this.extractCompanyFromSubject(subject);
      const role = this.extractRoleFromSnippet(body);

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
      full.includes('rejected') ||
      full.includes('unfortunately') ||
      full.includes('lamentamos') ||
      full.includes('we regret')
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
      full.includes('entrevista') ||
      full.includes('interview') ||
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
      full.includes('technical test') ||
      full.includes('challenge') ||
      full.includes('desafío')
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
    const linkedinPatterns = [
      /en\s+(.+?)\s+(fue|ha|está)/i,
      /at\s+(.+?)\s+(has|is|was)/i,
      /from\s+(.+?)[\s,]/i,
    ];

    for (const pattern of linkedinPatterns) {
      const match = subject.match(pattern);
      if (match?.[1]) return match[1].trim();
    }

    const fromName = from.match(/^([^<@]+)/)?.[1]?.trim();
    if (
      fromName &&
      !['noreply', 'jobs', 'no-reply', 'notifications'].some((w) =>
        fromName.toLowerCase().includes(w),
      )
    ) {
      return fromName;
    }

    return null;
  }

  private extractRoleFromSnippet(body: string): string | null {
    const lines = body
      .split(/\r?\n/)
      .map((x) => x.trim())
      .filter(Boolean);

    const sentIndex = lines.findIndex((l) =>
      l.includes('Se ha enviado tu solicitud a'),
    );

    if (sentIndex === -1) {
      return null;
    }

    return lines[sentIndex + 1] || null;
  }

  private extractJobUrl(body: string): string | null {
    const match = body.match(
      /https:\/\/www\.linkedin\.com\/comm\/jobs\/view\/[^\s]+/,
    );

    return match?.[0] ?? null;
  }
}
