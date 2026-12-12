import { Module } from '@nestjs/common';
import { InvitationService } from './invitation.service';
import { InvitationController } from './invitation.controller';
import { InvitationColorController } from './invitation.color.controller';
import { InvitationColorService } from './invitation.color.service';
import { DressCodeGroupController } from './dress-code-group.controller';
import { DressCodeGroupService } from './dress-code-group.service';
import { InvitationFaqController } from './invitation.faq.controller';
import { InvitationFaqService } from './invitation.faq.service';
import { InvitationMigrationController } from './invitation.migration.controller';
import { InvitationMigrationService } from './invitation.migration.service';
import { GuestGroupController } from './guest-group.controller';
import { GuestGroupService } from './guest-group.service';
import { GuestService } from './guest/guest.service';
import { SeatingController } from './seating/seating.controller';
import { SeatingService } from './seating/seating.service';
import { PaymentMethodController } from './payment-method.controller';
import { PaymentMethodService } from './payment-method.service';
import { PrismaService } from 'src/prisma/prisma.service';
import { SubController } from './sub/sub.controller';
import { SubService } from './sub/sub.service';
import { NestjsFormDataModule, MemoryStoredFile } from 'nestjs-form-data';

@Module({
  imports: [NestjsFormDataModule.config({ storage: MemoryStoredFile })],
  controllers: [
    InvitationController,
    InvitationColorController,
    DressCodeGroupController,
    InvitationFaqController,
    InvitationMigrationController,
    GuestGroupController,
    SeatingController,
    PaymentMethodController,
    SubController,
  ],
  providers: [
    InvitationService,
    InvitationColorService,
    DressCodeGroupService,
    InvitationFaqService,
    InvitationMigrationService,
    GuestGroupService,
    GuestService,
    SeatingService,
    PaymentMethodService,
    SubService,
    PrismaService,
  ],
})
export class InvitationModule {}
