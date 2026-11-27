import { Router } from 'express';
import { solicitacaoCancelamentoController } from '../controllers/solicitacaoCancelamentoController.js';
import { authenticate } from '../middlewares/authMiddleware.js';
import { isAdmin } from '../middlewares/roleMiddleware.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const router = Router();

// Toda decisão sobre cancelamento exige administrador autenticado.
router.use(authenticate);
router.use(isAdmin);

router.get('/', asyncHandler(solicitacaoCancelamentoController.listar));
router.get('/:id', asyncHandler(solicitacaoCancelamentoController.buscarPorId));
router.patch('/:id/aprovar', asyncHandler(solicitacaoCancelamentoController.aprovar));
router.patch('/:id/recusar', asyncHandler(solicitacaoCancelamentoController.recusar));

export default router;
