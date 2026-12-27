import { Test } from '@nestjs/testing';
import { getQueueToken } from '@nestjs/bullmq';
import { TicketsService } from '../tickets.service';
import {
  TICKET_SLA_QUEUE,
  TICKET_SLA_SCAN_JOB,
  TicketSlaProcessor,
} from './ticket-sla.job';

describe('TicketSlaProcessor', () => {
  let processor: TicketSlaProcessor;
  let queue: any;
  let service: any;

  beforeEach(async () => {
    queue = { upsertJobScheduler: jest.fn() };
    service = { checkSla: jest.fn() };
    const module = await Test.createTestingModule({
      providers: [
        TicketSlaProcessor,
        { provide: getQueueToken(TICKET_SLA_QUEUE), useValue: queue },
        { provide: TicketsService, useValue: service },
      ],
    }).compile();
    processor = module.get(TicketSlaProcessor);
  });

  it('onModuleInit: schedules repeatable job with stable scheduler id', async () => {
    queue.upsertJobScheduler.mockResolvedValueOnce({ id: 'j1' });
    await processor.onModuleInit();
    expect(queue.upsertJobScheduler).toHaveBeenCalledWith(
      `${TICKET_SLA_QUEUE}:repeatable:scan`,
      { pattern: '*/30 * * * *' },
      expect.objectContaining({
        name: TICKET_SLA_SCAN_JOB,
        data: expect.any(Object),
        opts: expect.objectContaining({
          removeOnComplete: { count: 50 },
          removeOnFail: { count: 50 },
        }),
      }),
    );
  });

  it('onModuleInit: swallows queue schedule failure (logged, not thrown)', async () => {
    queue.upsertJobScheduler.mockRejectedValueOnce(new Error('redis down'));
    await expect(processor.onModuleInit()).resolves.toBeUndefined();
  });

  it('process: calls checkSla and returns its result', async () => {
    service.checkSla.mockResolvedValueOnce({
      scanned: 5,
      overdue: 2,
      alerted: 1,
    });
    const r = await processor.process({ id: 'job1' } as any);
    expect(r).toEqual({ scanned: 5, overdue: 2, alerted: 1 });
    expect(service.checkSla).toHaveBeenCalled();
  });
});
