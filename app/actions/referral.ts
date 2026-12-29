'use server'

import { PrismaClient } from '@prisma/client';
import { revalidatePath } from 'next/cache';
import { createReferralPacket } from '@/lib/pdf-assembler';

const prisma = new PrismaClient();

// Step 1: Generate the PDF and return it as a Base64 string for the UI to preview
export async function generatePreview(formData: FormData) {
  try {
    const specialistId = formData.get('specialistId') as string;
    const specialist = await prisma.specialist.findUnique({ where: { id: specialistId } });
    
    if (!specialist) throw new Error('Specialist not found.');

    const uploadedFiles = formData.getAll('attachments') as File[];
    const buffers: Buffer[] = [];
    
    for (const file of uploadedFiles) {
      if (file && file.size > 0) {
        buffers.push(Buffer.from(await file.arrayBuffer()));
      }
    }

    const packetBytes = await createReferralPacket({
      patientName: formData.get('patientName'),
      patientSex: formData.get('patientSex'),
      patientDob: formData.get('patientDob'),
      patientPhone: formData.get('patientPhone'),
      patientInsurance: formData.get('patientInsurance'),
      notes: formData.get('notes'),
      authNumber: formData.get('authNumber'),
      authVisits: formData.get('authVisits'),
      authDates: formData.get('authDates'),
      specialty: specialist.specialty,
      specialistName: specialist.name,
      specialistAddress: specialist?.address || '',
      specialistPhone: specialist.phone,
      specialistFax: specialist.intakeFax || '',
      specialistNpi: specialist.npi,
    }, buffers);

    const base64Pdf = Buffer.from(packetBytes).toString('base64');
    
    return { success: true, pdfData: base64Pdf };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

// Step 2: Log the downloaded packet to the tracker (Documo removed)
export async function transmitFax(
  patientName: string,
  patientDob: string,
  specialistId: string,
  trackerId: string | null
) {
  try {
    // Calculate 10 Business Day Due Date
    const dueDate = new Date();
    let addedDays = 0;
    while (addedDays < 10) {
      dueDate.setDate(dueDate.getDate() + 1);
      if (dueDate.getDay() !== 0 && dueDate.getDay() !== 6) {
        addedDays++;
      }
    }

    const todayStr = new Date().toLocaleDateString('en-US', { month: 'numeric', day: 'numeric' });
    const completedText = `jessi downloaded packet ${todayStr}`;

    const dbPayload = {
      patientName,
      patientDob,
      specialistId,
      faxStatus: 'downloaded',
      pageCount: 1,
      dueDate: dueDate,
      isCompleted: true,
      completedInfo: completedText,
    };

    if (trackerId) {
      await prisma.referralTransmission.update({
        where: { id: trackerId },
        data: dbPayload
      });
    } else {
      await prisma.referralTransmission.create({
        data: dbPayload
      });
    }

    revalidatePath('/tracker');

    return { success: true, message: 'Packet downloaded and logged to tracker!' };
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}