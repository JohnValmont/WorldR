import { Router } from 'express';
import { BankController } from '../controllers/bank.controller';
import { authMiddleware } from '../middlewares/auth.middleware';

const router = Router();

router.use(authMiddleware);

router.get('/', BankController.listBanks);
router.get('/loans', BankController.getMyLoans);
router.get('/dossier/personal', BankController.getPersonalCreditDossier);
// Personal routes come before /loan/:companyId/... so 'personal' is never read as a company id.
router.post('/loan/personal/quote', BankController.quotePersonalLoan);
router.post('/loan/personal/take', BankController.takePersonalLoan);
router.get('/dossier/:companyId', BankController.getCreditDossier);
router.post('/loan/:companyId/quote', BankController.quoteLoan);
router.post('/loan/:companyId/take', BankController.takeLoan);
router.get('/institution/:bankId', BankController.getInstitutionData);

export default router;
