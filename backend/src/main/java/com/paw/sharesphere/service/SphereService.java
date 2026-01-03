package com.paw.sharesphere.service;

import com.paw.sharesphere.dto.*;
import com.paw.sharesphere.model.Sphere;
import com.paw.sharesphere.model.SphereInvitation;
import com.paw.sharesphere.model.SphereMember;
import com.paw.sharesphere.model.User;
import com.paw.sharesphere.model.enums.SphereRole;
import com.paw.sharesphere.repository.SphereInvitationRepository;
import com.paw.sharesphere.repository.SphereMemberRepository;
import com.paw.sharesphere.repository.SphereRepository;
import com.paw.sharesphere.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;

@Service
@RequiredArgsConstructor
public class SphereService {

    private final SphereRepository sphereRepository;
    private final SphereMemberRepository sphereMemberRepository;
    private final UserRepository userRepository;
    private final SphereInvitationRepository invitationRepository;
    private final EmailService emailService;

    @Transactional
    public SphereResponseDto createSphere(SphereDto dto, String userEmail) {
        User owner = userRepository.findByEmail(userEmail)
                .orElseThrow(() -> new RuntimeException("User not found"));

        Sphere sphere = new Sphere();
        sphere.setName(dto.name());
        sphere.setDescription(dto.description());
        sphere.setCreatedAt(LocalDateTime.now(ZoneId.of("Europe/Bucharest")));

        sphere = sphereRepository.save(sphere);

        SphereMember membership = SphereMember.builder()
                .sphere(sphere)
                .user(owner)
                .role(SphereRole.OWNER)
                .build();

        sphereMemberRepository.save(membership);

        return mapToResponse(sphere, SphereRole.OWNER);
    }

    private SphereResponseDto mapToResponse(Sphere sphere, SphereRole role) {
        return new SphereResponseDto(
                sphere.getId(),
                sphere.getName(),
                sphere.getDescription(),
                role.name(),
                sphere.getCreatedAt()
        );
    }

    @Transactional(readOnly = true)
    public List<SphereResponseDto> getUserSpheres(String userEmail) {
        List<Sphere> spheres = sphereRepository.findAllByUserEmail(userEmail);

        return spheres.stream()
                .map(sphere -> {
                    SphereRole role = sphere.getMembers().stream()
                            .filter(m -> m.getUser().getEmail().equals(userEmail))
                            .findFirst()
                            .map(SphereMember::getRole)
                            .orElse(SphereRole.VIEWER);

                    return mapToResponse(sphere, role);
                })
                .toList();
    }

    @Transactional(readOnly = true)
    public SphereResponseDto getSphere(Long sphereId, String userEmail) {
        Sphere sphere = sphereRepository.findById(sphereId)
                .orElseThrow(() -> new RuntimeException("Sphere not found"));

        boolean member = sphere.getMembers().stream()
                .anyMatch(m -> m.getUser().getEmail().equalsIgnoreCase(userEmail));
        if (!member) {
            throw new RuntimeException("User is not a member of the sphere");
        }

        SphereRole role = sphere.getMembers().stream()
                .filter(m -> m.getUser().getEmail().equals(userEmail))
                .findFirst()
                .map(SphereMember::getRole)
                .orElse(SphereRole.VIEWER);

        return mapToResponse(sphere, role);
    }

    public SphereResponseDto getSphereById(Long sphereId, String userEmail) {
        Sphere sphere = sphereRepository.findById(sphereId)
                .orElseThrow(() -> new RuntimeException("Sphere not found"));

        SphereMember member = sphere.getMembers().stream()
                .filter(m -> m.getUser().getEmail().equals(userEmail))
                .findFirst()
                .orElseThrow(() -> new RuntimeException("Access Denied: You are not a member of this sphere"));

        return mapToResponse(sphere, member.getRole());
    }

    // --- TICKET #24: Invite User ---
    @Transactional
    public void inviteUser(Long sphereId, String inviterEmail, String targetEmail) {
        Sphere sphere = sphereRepository.findById(sphereId)
                .orElseThrow(() -> new RuntimeException("Sphere not found"));

        SphereMember inviter = sphere.getMembers().stream()
                .filter(m -> m.getUser().getEmail().equals(inviterEmail))
                .findFirst()
                .orElseThrow(() -> new RuntimeException("You are not a member of this sphere"));

        if (inviter.getRole() != SphereRole.OWNER && inviter.getRole() != SphereRole.ADMIN) {
            throw new RuntimeException("Only Owners and Admins can invite new members");
        }

        var userOptional = userRepository.findByEmail(targetEmail);

        if (userOptional.isPresent()) {
            User targetUser = userOptional.get();

            boolean alreadyMember = sphere.getMembers().stream()
                    .anyMatch(m -> m.getUser().getId().equals(targetUser.getId()));

            if (alreadyMember) {
                throw new RuntimeException("User is already a member of this sphere");
            }

            SphereMember newMembership = SphereMember.builder()
                    .sphere(sphere)
                    .user(targetUser)
                    .role(SphereRole.VIEWER)
                    .build();

            sphereMemberRepository.save(newMembership);

        } else {

            boolean invitationExists = invitationRepository.findAllByEmail(targetEmail).stream()
                    .anyMatch(inv -> inv.getSphere().getId().equals(sphereId));

            if (invitationExists) {
                throw new RuntimeException("Invitation already sent to this email");
            }

            SphereInvitation invitation = SphereInvitation.builder()
                    .email(targetEmail)
                    .sphere(sphere)
                    .invitedBy(inviterEmail)
                    .build();

            invitationRepository.save(invitation);

            emailService.sendInvitationEmail(targetEmail, sphere.getName());
        }
    }

    @Transactional(readOnly = true)
    public SphereDetailDto getSphereDetails(Long sphereId, String userEmail) {
        Sphere sphere = sphereRepository.findById(sphereId)
                .orElseThrow(() -> new RuntimeException("Sphere not found"));

        SphereMember currentUserMember = sphere.getMembers().stream()
                .filter(m -> m.getUser().getEmail().equals(userEmail))
                .findFirst()
                .orElseThrow(() -> new RuntimeException("Access Denied: You are not a member of this sphere"));

        // Get owner
        SphereMember ownerMember = sphere.getMembers().stream()
                .filter(m -> m.getRole() == SphereRole.OWNER)
                .findFirst()
                .orElseThrow(() -> new RuntimeException("Sphere has no owner"));

        User owner = ownerMember.getUser();
        UserDto ownerDto = new UserDto(
                owner.getId(),
                owner.getEmail(),
                owner.getFirstName(),
                owner.getLastName()
        );

        // Get all members
        List<MemberDto> members = sphere.getMembers().stream()
                .map(m -> new MemberDto(
                        m.getUser().getId(),
                        m.getUser().getFirstName(),
                        m.getUser().getLastName(),
                        m.getUser().getEmail(),
                        m.getRole().name(),
                        m.getJoinedAt()
                ))
                .toList();

        // Get recent documents (empty for now, will be populated when document service is ready)
        List<DocumentResponseDto> recentDocuments = new ArrayList<>();

        return new SphereDetailDto(
                sphere.getId(),
                sphere.getName(),
                sphere.getDescription(),
                currentUserMember.getRole().name(),
                sphere.getCreatedAt(),
                sphere.getMembers().size(),
                0, // documentCount - will be updated when document service is ready
                ownerDto,
                members,
                recentDocuments
        );
    }

    @Transactional
    public void addMemberToSphere(Long sphereId, Long userId, String requesterEmail) {
        Sphere sphere = sphereRepository.findById(sphereId)
                .orElseThrow(() -> new RuntimeException("Sphere not found"));

        SphereMember requester = sphere.getMembers().stream()
                .filter(m -> m.getUser().getEmail().equals(requesterEmail))
                .findFirst()
                .orElseThrow(() -> new RuntimeException("You are not a member of this sphere"));

        if (requester.getRole() != SphereRole.OWNER && requester.getRole() != SphereRole.ADMIN) {
            throw new RuntimeException("Only Owners and Admins can add new members");
        }

        User userToAdd = userRepository.findById(userId)
                .orElseThrow(() -> new RuntimeException("User not found"));

        boolean alreadyMember = sphere.getMembers().stream()
                .anyMatch(m -> m.getUser().getId().equals(userId));

        if (alreadyMember) {
            throw new RuntimeException("User is already a member of this sphere");
        }

        SphereMember newMembership = SphereMember.builder()
                .sphere(sphere)
                .user(userToAdd)
                .role(SphereRole.VIEWER)
                .build();

        sphereMemberRepository.save(newMembership);
    }


}